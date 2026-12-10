import type { Kline, Symbol, Tier } from '@volsentry/schemas';
import { RollingBaseline, type BaselineStats } from './baseline.js';
import {
  MINUTE_MS,
  nextEwma,
  parkinsonVolatility,
  realizedVolatility,
  volumeRatio,
} from './features.js';
import type { DetectedAlert, DetectedRow, DetectorOutput, DetectorSettings } from './types.js';

const HISTORY_MINUTES = 1440;
const PARKINSON_MINUTES = 15;
const VOLUME_WINDOW_MINUTES = 60;

export interface DetectorState {
  lastOpenTime: number | null;
  inEpisode: boolean;
  episodeStart: string | null;
  maxTier: Tier;
  cooldownUntil: number | null;
}

/**
 * Deterministic, per-symbol detector. It performs no I/O and is shared by the
 * live processor and the offline backtest.
 */
export class DetectorEngine {
  private readonly closes = new Map<number, number>();
  private readonly candles = new Map<number, Kline>();
  private readonly quotes = new Map<number, number>();
  private readonly baseline: RollingBaseline;
  private lastOpenTime: number | null = null;
  private ewma: number | null = null;
  private inEpisode = false;
  private episodeStart: string | null = null;
  private maxTier: Tier = 'Normal';
  private exitStreak = 0;
  private cooldownUntil: number | null = null;

  constructor(
    private readonly symbol: Symbol,
    private readonly settings: DetectorSettings,
  ) {
    this.baseline = RollingBaseline.fromSettings(settings);
  }

  process(kline: Kline): DetectorOutput | null {
    if (kline.symbol !== this.symbol) {
      throw new Error(`Detector for ${this.symbol} received ${kline.symbol}`);
    }
    if (!kline.isClosed) return null;
    if (this.lastOpenTime !== null && kline.openTime <= this.lastOpenTime) return null;

    const gapMinutes =
      this.lastOpenTime === null
        ? 0
        : Math.max(0, Math.round((kline.openTime - this.lastOpenTime) / MINUTE_MS) - 1);
    const continuous = this.lastOpenTime !== null && gapMinutes === 0;
    const previousClose = this.closes.get(kline.openTime - MINUTE_MS);

    this.closes.set(kline.openTime, kline.close);
    this.candles.set(kline.openTime, kline);
    this.quotes.set(kline.openTime, kline.quoteVolume);
    this.prune(kline.openTime);

    const vol5m = realizedVolatility(
      this.closes,
      kline.openTime,
      5,
      this.settings.minValidFraction,
    );
    const vol15m = realizedVolatility(
      this.closes,
      kline.openTime,
      15,
      this.settings.minValidFraction,
    );
    const vol1h = realizedVolatility(
      this.closes,
      kline.openTime,
      60,
      this.settings.minValidFraction,
    );
    const vol24h = realizedVolatility(
      this.closes,
      kline.openTime,
      HISTORY_MINUTES,
      this.settings.minValidFraction,
    );

    if (previousClose !== undefined && previousClose > 0 && kline.close > 0) {
      this.ewma = nextEwma(
        this.ewma,
        Math.log(kline.close / previousClose),
        this.settings.ewmaLambda,
        continuous,
      );
    } else if (!continuous) {
      this.ewma = null;
    }

    const parkinson = parkinsonVolatility(
      this.candles,
      kline.openTime,
      PARKINSON_MINUTES,
      this.settings.minValidFraction,
    );
    const volume = volumeRatio(
      this.quotes,
      kline.openTime,
      VOLUME_WINDOW_MINUTES,
      this.settings.minValidFraction,
    );

    const windowEnd = kline.openTime + MINUTE_MS;
    const stats = this.baseline.stats(windowEnd);
    let baselineMean: number | null = null;
    let baselineStd: number | null = null;
    let z: number | null = null;
    let percentile: number | null = null;
    let tier: Tier = 'Normal';

    if (stats && vol15m !== null) {
      baselineMean = stats.mean;
      baselineStd = stats.effectiveStd;
      z = (vol15m - stats.mean) / stats.effectiveStd;
      percentile = stats.percentile(vol15m);
      tier = this.classify(z, vol15m);
    }

    const isGridSample = windowEnd % (this.settings.baselineGridMinutes * MINUTE_MS) === 0;
    if (isGridSample && vol15m !== null) {
      this.baseline.add(windowEnd, vol15m);
    }

    const ts = new Date(kline.closeTime).toISOString();
    const alerts = this.transition(tier, vol15m, z, stats, ts, kline.closeTime);

    const row: DetectedRow = {
      symbol: this.symbol,
      ts,
      openTime: kline.openTime,
      close: kline.close,
      vol5m,
      vol15m,
      vol1h,
      vol24h,
      ewma: this.ewma,
      parkinson,
      volumeRatio: volume,
      baselineMean,
      baselineStd,
      z,
      percentile,
      tier,
      inEpisode: this.inEpisode,
      warmingUp: stats === null,
      gapMinutes,
    };

    this.lastOpenTime = kline.openTime;
    return { row, alerts };
  }

  state(): DetectorState {
    return {
      lastOpenTime: this.lastOpenTime,
      inEpisode: this.inEpisode,
      episodeStart: this.episodeStart,
      maxTier: this.maxTier,
      cooldownUntil: this.cooldownUntil,
    };
  }

  /** Baseline maturity, used by the processor health endpoint. */
  warmup(): { samples: number; warmingUp: boolean } {
    const windowEnd = (this.lastOpenTime ?? 0) + MINUTE_MS;
    const samples = this.baseline.count(windowEnd);
    return { samples, warmingUp: samples < this.settings.minBaselinePoints };
  }

  private classify(z: number, vol15m: number): Tier {
    const floor = this.settings.floors[this.symbol] ?? this.settings.floors.default ?? 0;
    if (vol15m < floor) return 'Normal';
    if (z >= this.settings.highZ) return 'High';
    if (z >= this.settings.elevatedZ) return 'Elevated';
    return 'Normal';
  }

  private transition(
    tier: Tier,
    vol15m: number | null,
    z: number | null,
    stats: BaselineStats | null,
    ts: string,
    closeTime: number,
  ): DetectedAlert[] {
    const alerts: DetectedAlert[] = [];

    if (vol15m === null || z === null || stats === null) {
      this.exitStreak = 0;
      return alerts;
    }

    if (this.inEpisode) {
      if (tier === 'High' && this.maxTier !== 'High') {
        this.maxTier = 'High';
        alerts.push(
          this.alert('escalate', 'High', ts, vol15m, stats, z, 'High volatility threshold reached'),
        );
      }

      if (z < this.settings.exitZ) {
        this.exitStreak += 1;
      } else {
        this.exitStreak = 0;
      }

      if (this.exitStreak >= this.settings.exitConfirmMinutes) {
        alerts.push(
          this.alert(
            'close',
            this.maxTier,
            ts,
            vol15m,
            stats,
            z,
            `z stayed below ${this.settings.exitZ} for ${this.settings.exitConfirmMinutes} minutes`,
          ),
        );
        this.inEpisode = false;
        this.episodeStart = null;
        this.cooldownUntil = closeTime + this.settings.cooldownMinutes * MINUTE_MS;
        this.exitStreak = 0;
        this.maxTier = 'Normal';
      }

      return alerts;
    }

    if (tier !== 'Normal') {
      const coolingDown = this.cooldownUntil !== null && closeTime < this.cooldownUntil;
      if (!coolingDown) {
        this.inEpisode = true;
        this.episodeStart = ts;
        this.maxTier = tier;
        this.exitStreak = 0;
        alerts.push(
          this.alert(
            'open',
            tier,
            ts,
            vol15m,
            stats,
            z,
            `${tier} volatility: z=${z.toFixed(2)} against ${stats.count} baseline samples`,
          ),
        );
      }
    }

    return alerts;
  }

  private alert(
    type: DetectedAlert['type'],
    tier: Tier,
    ts: string,
    vol15m: number,
    stats: BaselineStats,
    z: number,
    reason: string,
  ): DetectedAlert {
    const episodeStart = this.episodeStart ?? ts;
    return {
      alertId: `${this.symbol}-${Date.parse(episodeStart)}`,
      symbol: this.symbol,
      type,
      tier,
      episodeStart,
      ts,
      vol15m,
      baselineMean: stats.mean,
      baselineStd: stats.effectiveStd,
      z,
      reason: type === 'close' ? `${reason}; last z=${z.toFixed(2)} at ${this.symbol}` : reason,
    };
  }

  /**
   * Drops history older than the longest look-back. Candles arrive in strict
   * time order, so the oldest keys are at the front of the map and the scan
   * stops at the first key that is still inside the window.
   */
  private prune(openTime: number): void {
    const cutoff = openTime - HISTORY_MINUTES * MINUTE_MS;
    for (const key of this.closes.keys()) {
      if (key >= cutoff) break;
      this.closes.delete(key);
      this.candles.delete(key);
      this.quotes.delete(key);
    }
  }
}
