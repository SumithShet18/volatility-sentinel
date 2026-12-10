import {
  DetectorEngine,
  type DetectedAlert,
  type DetectedRow,
  type DetectorSettings,
} from '@volsentry/detector';
import type { Kline, Symbol, Tier } from '@volsentry/schemas';

const MINUTE_MS = 60_000;

/**
 * Postgres accepts at most 65535 bind parameters in one statement. Insert
 * batches are sized from the column count, not a fixed row count, so a wide row
 * cannot exceed the protocol limit.
 */
export const MAX_BIND_PARAMETERS = 60_000;

export function rowsPerStatement(columnCount: number): number {
  if (!Number.isInteger(columnCount) || columnCount <= 0) {
    throw new Error(`columnCount must be a positive integer, received ${columnCount}`);
  }
  return Math.max(1, Math.floor(MAX_BIND_PARAMETERS / columnCount));
}

/** Severity order used when an episode escalates. */
const TIER_SEVERITY: Record<Tier, number> = { Normal: 0, Elevated: 1, High: 2 };

export interface ArchiveIndexOptions {
  symbol: Symbol;
  /** The detector settings; the archive is read with the live configuration. */
  settings: DetectorSettings;
  /** Minutes between the grid rows kept outside episode windows. */
  gridMinutes: number;
  /** Config version stamped on every stored row. */
  configVersion: string;
}

export interface ArchiveVolatilityRow {
  symbol: Symbol;
  ts: string;
  openTime: number;
  close: number;
  vol5m: number | null;
  vol15m: number | null;
  vol1h: number | null;
  vol24h: number | null;
  ewma: number | null;
  parkinson: number | null;
  volumeRatio: number | null;
  baselineMean: number | null;
  baselineStd: number | null;
  z: number | null;
  percentile: number | null;
  tier: Tier;
  inEpisode: boolean;
  warmingUp: boolean;
  gapMinutes: number;
  configVersion: string;
  source: 'archive';
}

export interface ArchiveEpisode {
  alertId: string;
  symbol: Symbol;
  tier: Tier;
  maxTier: Tier;
  startedAt: string;
  lastAlertAt: string;
  closedAt: string | null;
  source: 'archive';
}

export interface ArchiveAlert {
  alertId: string;
  type: 'open' | 'escalate' | 'close';
  symbol: Symbol;
  tier: Tier;
  episodeStart: string;
  ts: string;
  vol15m: number;
  baselineMean: number | null;
  baselineStd: number | null;
  z: number | null;
  reason: string;
  configVersion: string;
  source: 'archive';
}

/**
 * The archive index keeps every minute of an episode window and one row per
 * grid step outside it. Episodes are what `find_similar_episodes` retrieves,
 * so a dropped episode would silently remove an analogue; the grid rows keep
 * the feature lookup and the risk tools working across the whole archive.
 */
export function shouldStoreVolatilityRow(
  row: Pick<DetectedRow, 'openTime' | 'inEpisode'>,
  gridMinutes: number,
): boolean {
  const gridMs = gridMinutes * MINUTE_MS;
  const windowEnd = row.openTime + MINUTE_MS;
  return row.inEpisode || windowEnd % gridMs === 0;
}

/** Applies one detector alert to the episode it belongs to. */
export function applyAlertToEpisode(
  episode: ArchiveEpisode | null,
  alert: DetectedAlert,
): ArchiveEpisode {
  if (episode === null || alert.type === 'open') {
    return {
      alertId: alert.alertId,
      symbol: alert.symbol,
      tier: alert.tier,
      maxTier: alert.tier,
      startedAt: alert.episodeStart,
      lastAlertAt: alert.ts,
      closedAt: null,
      source: 'archive',
    };
  }

  if (alert.type === 'escalate') {
    return {
      ...episode,
      maxTier:
        TIER_SEVERITY[alert.tier] > TIER_SEVERITY[episode.maxTier] ? alert.tier : episode.maxTier,
      lastAlertAt: alert.ts,
    };
  }

  return { ...episode, closedAt: alert.ts, lastAlertAt: alert.ts };
}

/**
 * Runs the live detector over historical candles and collects the read model
 * that `find_similar_episodes` reads: volatility rows and closed episodes.
 */
export class ArchiveIndexBuilder {
  private readonly engine: DetectorEngine;
  private readonly rows: ArchiveVolatilityRow[] = [];
  private readonly episodeMap = new Map<string, ArchiveEpisode>();
  private readonly alertList: ArchiveAlert[] = [];

  constructor(private readonly options: ArchiveIndexOptions) {
    this.engine = new DetectorEngine(options.symbol, options.settings);
  }

  process(kline: Kline): void {
    const output = this.engine.process(kline);
    if (output === null) return;

    if (shouldStoreVolatilityRow(output.row, this.options.gridMinutes)) {
      this.rows.push(toArchiveRow(output.row, this.options.configVersion));
    }

    for (const alert of output.alerts) {
      const existing = this.episodeMap.get(alert.alertId) ?? null;
      this.episodeMap.set(alert.alertId, applyAlertToEpisode(existing, alert));
      this.alertList.push({
        alertId: alert.alertId,
        type: alert.type,
        symbol: alert.symbol,
        tier: alert.tier,
        episodeStart: alert.episodeStart,
        ts: alert.ts,
        vol15m: alert.vol15m,
        baselineMean: alert.baselineMean,
        baselineStd: alert.baselineStd,
        z: alert.z,
        reason: alert.reason,
        configVersion: this.options.configVersion,
        source: 'archive',
      });
    }
  }

  volatilityRows(): readonly ArchiveVolatilityRow[] {
    return this.rows;
  }

  episodes(): readonly ArchiveEpisode[] {
    return [...this.episodeMap.values()];
  }

  alerts(): readonly ArchiveAlert[] {
    return this.alertList;
  }
}

function toArchiveRow(row: DetectedRow, configVersion: string): ArchiveVolatilityRow {
  return {
    symbol: row.symbol,
    ts: row.ts,
    openTime: row.openTime,
    close: row.close,
    vol5m: row.vol5m,
    vol15m: row.vol15m,
    vol1h: row.vol1h,
    vol24h: row.vol24h,
    ewma: row.ewma,
    parkinson: row.parkinson,
    volumeRatio: row.volumeRatio,
    baselineMean: row.baselineMean,
    baselineStd: row.baselineStd,
    z: row.z,
    percentile: row.percentile,
    tier: row.tier,
    inEpisode: row.inEpisode,
    warmingUp: row.warmingUp,
    gapMinutes: row.gapMinutes,
    configVersion,
    source: 'archive',
  };
}
