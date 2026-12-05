import type { AlertEvent, Kline, VolatilityRow } from '@volsentry/schemas';

export type CandleSource = 'live' | 'replay' | 'archive';

const CANDLE_COLUMNS = `
  symbol, ts, open_time, close_time,
  open, high, low, close,
  volume, quote_volume, trades, source
`;

const CANDLE_CONFLICT = `
ON CONFLICT (symbol, ts) DO UPDATE SET
  open_time = EXCLUDED.open_time,
  close_time = EXCLUDED.close_time,
  open = EXCLUDED.open,
  high = EXCLUDED.high,
  low = EXCLUDED.low,
  close = EXCLUDED.close,
  volume = EXCLUDED.volume,
  quote_volume = EXCLUDED.quote_volume,
  trades = EXCLUDED.trades,
  source = EXCLUDED.source
`;

/** Builds one multi-row candle upsert; duplicate open times keep the last row. */
export function candleBulkInsert(
  rows: readonly Kline[],
  source: CandleSource,
): { text: string; values: unknown[] } {
  const unique = [...new Map(rows.map((row) => [`${row.symbol}|${row.openTime}`, row])).values()];
  const values: unknown[] = [];
  const tuples = unique.map((row) => {
    const params = candleParams(row, source);
    const placeholders = params.map((_, index) => `$${values.length + index + 1}`);
    values.push(...params);
    return `(${placeholders.join(', ')})`;
  });

  return {
    text: `INSERT INTO candles (${CANDLE_COLUMNS}) VALUES ${tuples.join(', ')} ${CANDLE_CONFLICT}`,
    values,
  };
}

export function candleParams(row: Kline, source: CandleSource): unknown[] {
  return [
    row.symbol,
    new Date(row.closeTime).toISOString(),
    row.openTime,
    row.closeTime,
    row.open,
    row.high,
    row.low,
    row.close,
    row.volume,
    row.quoteVolume,
    row.trades,
    source,
  ];
}

const VOLATILITY_COLUMNS = `
  symbol, ts, open_time, close,
  vol_5m, vol_15m, vol_1h, vol_24h,
  ewma, parkinson, volume_ratio,
  baseline_mean, baseline_std, z, percentile,
  tier, in_episode, warming_up, gap_minutes,
  latency_ms, config_version, source
`;

const VOLATILITY_CONFLICT = `
ON CONFLICT (symbol, ts) DO UPDATE SET
  open_time = EXCLUDED.open_time,
  close = EXCLUDED.close,
  vol_5m = EXCLUDED.vol_5m,
  vol_15m = EXCLUDED.vol_15m,
  vol_1h = EXCLUDED.vol_1h,
  vol_24h = EXCLUDED.vol_24h,
  ewma = EXCLUDED.ewma,
  parkinson = EXCLUDED.parkinson,
  volume_ratio = EXCLUDED.volume_ratio,
  baseline_mean = EXCLUDED.baseline_mean,
  baseline_std = EXCLUDED.baseline_std,
  z = EXCLUDED.z,
  percentile = EXCLUDED.percentile,
  tier = EXCLUDED.tier,
  in_episode = EXCLUDED.in_episode,
  warming_up = EXCLUDED.warming_up,
  gap_minutes = EXCLUDED.gap_minutes,
  latency_ms = EXCLUDED.latency_ms,
  config_version = EXCLUDED.config_version,
  source = EXCLUDED.source
`;

export const VOLATILITY_UPSERT = `
INSERT INTO volatility (${VOLATILITY_COLUMNS}) VALUES (
  $1, $2, $3, $4,
  $5, $6, $7, $8,
  $9, $10, $11,
  $12, $13, $14, $15,
  $16, $17, $18, $19,
  $20, $21, $22
)
${VOLATILITY_CONFLICT}
`;

/** Builds one multi-row upsert for a batch; duplicate keys keep the last row. */
export function volatilityBulkInsert(rows: readonly VolatilityRow[]): {
  text: string;
  values: unknown[];
} {
  const unique = [...new Map(rows.map((row) => [`${row.symbol}|${row.ts}`, row])).values()];
  const values: unknown[] = [];
  const tuples = unique.map((row) => {
    const params = volatilityParams(row);
    const placeholders = params.map((_, index) => `$${values.length + index + 1}`);
    values.push(...params);
    return `(${placeholders.join(', ')})`;
  });

  return {
    text: `INSERT INTO volatility (${VOLATILITY_COLUMNS}) VALUES ${tuples.join(', ')} ${VOLATILITY_CONFLICT}`,
    values,
  };
}

export function volatilityParams(row: VolatilityRow): unknown[] {
  return [
    row.symbol,
    row.ts,
    row.openTime,
    row.close,
    row.vol5m,
    row.vol15m,
    row.vol1h,
    row.vol24h,
    row.ewma,
    row.parkinson,
    row.volumeRatio,
    row.baselineMean,
    row.baselineStd,
    row.z,
    row.percentile,
    row.tier,
    row.inEpisode,
    row.warmingUp,
    row.gapMinutes,
    row.latencyMs,
    row.configVersion,
    row.source,
  ];
}

export const ALERT_INSERT = `
INSERT INTO alerts (
  alert_id, type, symbol, tier, episode_start, ts,
  vol_15m, baseline_mean, baseline_std, z, reason,
  config_version, detector_version, source
) VALUES (
  $1, $2, $3, $4, $5, $6,
  $7, $8, $9, $10, $11,
  $12, $13, $14
)
ON CONFLICT (alert_id, type) DO NOTHING
`;

export function alertParams(alert: AlertEvent): unknown[] {
  return [
    alert.alertId,
    alert.type,
    alert.symbol,
    alert.tier,
    alert.episodeStart,
    alert.ts,
    alert.vol15m,
    alert.baselineMean,
    alert.baselineStd,
    alert.z,
    alert.reason,
    alert.configVersion,
    alert.detectorVersion,
    alert.source,
  ];
}

export const EPISODE_UPSERT = `
INSERT INTO episodes (
  alert_id, symbol, tier, max_tier, started_at, last_alert_at, closed_at, source
) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
ON CONFLICT (alert_id) DO UPDATE SET
  last_alert_at = EXCLUDED.last_alert_at,
  max_tier = CASE
    WHEN episodes.max_tier = 'High' OR EXCLUDED.max_tier = 'High' THEN 'High'
    ELSE EXCLUDED.max_tier
  END,
  closed_at = COALESCE(EXCLUDED.closed_at, episodes.closed_at)
`;

export interface EpisodeParams {
  tier: 'Normal' | 'Elevated' | 'High';
  maxTier: 'Normal' | 'Elevated' | 'High';
  closedAt: string | null;
}

export function episodeShape(alert: AlertEvent): EpisodeParams {
  if (alert.type === 'open') {
    return { tier: alert.tier, maxTier: alert.tier, closedAt: null };
  }
  if (alert.type === 'escalate') {
    return { tier: 'Elevated', maxTier: 'High', closedAt: null };
  }
  return { tier: alert.tier, maxTier: alert.tier, closedAt: alert.ts };
}

export function episodeParams(alert: AlertEvent): unknown[] {
  const shape = episodeShape(alert);
  return [
    alert.alertId,
    alert.symbol,
    shape.tier,
    shape.maxTier,
    alert.episodeStart,
    alert.ts,
    shape.closedAt,
    alert.source,
  ];
}

export const DETECTOR_CONFIG_INSERT = `
INSERT INTO detector_configs (version, params)
VALUES ($1, $2::jsonb)
ON CONFLICT (version) DO NOTHING
`;
