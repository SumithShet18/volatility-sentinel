import { fileURLToPath } from 'node:url';
import { Pool, type PoolClient } from 'pg';
import { configVersion, loadConfig } from '@volsentry/config';
import { DETECTOR_VERSION } from '@volsentry/detector';
import { symbolSchema, type Kline, type Symbol } from '@volsentry/schemas';
import {
  ArchiveIndexBuilder,
  rowsPerStatement,
  type ArchiveAlert,
  type ArchiveEpisode,
  type ArchiveVolatilityRow,
} from './analogue-index.js';

const MINUTE_MS = 60_000;
const BATCH_ROWS = 50_000;
function argument(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length);
}

function parseDate(name: string, fallback: Date): Date {
  const value = argument(name);
  if (!value) return fallback;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new Error(`Invalid --${name} date: ${value}`);
  return parsed;
}

const config = loadConfig({
  path:
    process.env.CONFIG_PATH ??
    fileURLToPath(new URL('../../../config/default.yaml', import.meta.url)),
});
const from = parseDate('from', new Date('2020-01-01T00:00:00.000Z'));
const to = parseDate('to', new Date('2023-01-01T00:00:00.000Z'));
const dryRun = process.argv.includes('--dry-run');
const version = configVersion(config.detector);

const requested = argument('symbols')
  ?.split(',')
  .map((value) => value.trim())
  .filter(Boolean);
const symbols: Symbol[] = requested
  ? requested.map((value) => symbolSchema.parse(value))
  : [...config.binance.symbols];

interface CandleRow {
  symbol: Symbol;
  ts: Date | string;
  open_time: string | number;
  open: string | number;
  high: string | number;
  low: string | number;
  close: string | number;
  volume: string | number;
  quote_volume: string | number;
  trades: string | number;
}

function toKline(row: CandleRow): Kline {
  const closeTime = new Date(row.ts).getTime();
  return {
    symbol: row.symbol,
    openTime: Number(row.open_time),
    closeTime,
    open: Number(row.open),
    high: Number(row.high),
    low: Number(row.low),
    close: Number(row.close),
    volume: Number(row.volume),
    quoteVolume: Number(row.quote_volume),
    trades: Number(row.trades),
    isClosed: true,
    ingestTime: closeTime,
  };
}

const VOLATILITY_COLUMNS = [
  'symbol',
  'ts',
  'open_time',
  'close',
  'vol_5m',
  'vol_15m',
  'vol_1h',
  'vol_24h',
  'ewma',
  'parkinson',
  'volume_ratio',
  'baseline_mean',
  'baseline_std',
  'z',
  'percentile',
  'tier',
  'in_episode',
  'warming_up',
  'gap_minutes',
  'latency_ms',
  'config_version',
  'source',
];

function volatilityParams(row: ArchiveVolatilityRow): unknown[] {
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
    null,
    row.configVersion,
    row.source,
  ];
}

async function insertVolatilityRows(
  client: PoolClient,
  rows: readonly ArchiveVolatilityRow[],
): Promise<void> {
  if (rows.length === 0) return;
  const placeholders = rows.map((_, index) => {
    const start = index * VOLATILITY_COLUMNS.length + 1;
    const values = VOLATILITY_COLUMNS.map((_, offset) => `$${start + offset}`);
    return `(${values.join(', ')})`;
  });
  const values = rows.flatMap((row) => volatilityParams(row));
  await client.query(
    `INSERT INTO volatility (${VOLATILITY_COLUMNS.join(', ')})
     VALUES ${placeholders.join(', ')}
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
       config_version = EXCLUDED.config_version
     WHERE volatility.source = 'archive'`,
    values,
  );
}

async function insertEpisodes(
  client: PoolClient,
  episodes: readonly ArchiveEpisode[],
): Promise<void> {
  if (episodes.length === 0) return;
  const values: unknown[] = [];
  const placeholders = episodes.map((episode, index) => {
    const start = index * 8 + 1;
    values.push(
      episode.alertId,
      episode.symbol,
      episode.tier,
      episode.maxTier,
      episode.startedAt,
      episode.lastAlertAt,
      episode.closedAt,
      episode.source,
    );
    return `($${start}, $${start + 1}, $${start + 2}, $${start + 3}, $${start + 4}, $${start + 5}, $${start + 6}, $${start + 7})`;
  });
  await client.query(
    `INSERT INTO episodes (alert_id, symbol, tier, max_tier, started_at, last_alert_at, closed_at, source)
     VALUES ${placeholders.join(', ')}
     ON CONFLICT (alert_id) DO UPDATE SET
       tier = EXCLUDED.tier,
       max_tier = EXCLUDED.max_tier,
       started_at = EXCLUDED.started_at,
       last_alert_at = EXCLUDED.last_alert_at,
       closed_at = EXCLUDED.closed_at`,
    values,
  );
}

async function insertAlerts(client: PoolClient, alerts: readonly ArchiveAlert[]): Promise<void> {
  if (alerts.length === 0) return;
  const values: unknown[] = [];
  const placeholders = alerts.map((alert, index) => {
    const start = index * 14 + 1;
    values.push(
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
      DETECTOR_VERSION,
      alert.source,
    );
    return `($${start}, $${start + 1}, $${start + 2}, $${start + 3}, $${start + 4}, $${start + 5}, $${start + 6}, $${start + 7}, $${start + 8}, $${start + 9}, $${start + 10}, $${start + 11}, $${start + 12}, $${start + 13})`;
  });
  await client.query(
    `INSERT INTO alerts (alert_id, type, symbol, tier, episode_start, ts, vol_15m,
                         baseline_mean, baseline_std, z, reason, config_version,
                         detector_version, source)
     VALUES ${placeholders.join(', ')}
     ON CONFLICT (alert_id, type) DO UPDATE SET
       tier = EXCLUDED.tier,
       episode_start = EXCLUDED.episode_start,
       ts = EXCLUDED.ts,
       vol_15m = EXCLUDED.vol_15m,
       baseline_mean = EXCLUDED.baseline_mean,
       baseline_std = EXCLUDED.baseline_std,
       z = EXCLUDED.z,
       reason = EXCLUDED.reason,
       config_version = EXCLUDED.config_version`,
    values,
  );
}

async function buildSymbol(client: PoolClient, symbol: Symbol): Promise<void> {
  const builder = new ArchiveIndexBuilder({
    symbol,
    settings: config.detector,
    gridMinutes: config.detector.baselineGridMinutes,
    configVersion: version,
  });

  let cursor = new Date(from.getTime() - MINUTE_MS);
  let candles = 0;
  const started = Date.now();

  while (true) {
    const result = await client.query<CandleRow>(
      `SELECT symbol, ts, open_time, open, high, low, close, volume, quote_volume, trades
         FROM candles
        WHERE symbol = $1 AND source = 'archive' AND ts > $2 AND ts < $3
        ORDER BY ts ASC
        LIMIT $4`,
      [symbol, cursor.toISOString(), to.toISOString(), BATCH_ROWS],
    );

    if (result.rows.length === 0) break;

    for (const row of result.rows) {
      builder.process(toKline(row));
      candles += 1;
    }
    cursor = new Date(result.rows[result.rows.length - 1]!.ts);
    console.log(
      `  ${symbol}: ${candles} candles, ${builder.volatilityRows().length} rows, ` +
        `${builder.episodes().length} episodes, ${Math.round((Date.now() - started) / 1000)}s`,
    );
  }

  const episodes = builder.episodes();
  const alerts = builder.alerts();
  if (!dryRun) {
    const rows = builder.volatilityRows();
    const rowBatch = rowsPerStatement(VOLATILITY_COLUMNS.length);
    for (let start = 0; start < rows.length; start += rowBatch) {
      await insertVolatilityRows(client, rows.slice(start, start + rowBatch));
    }
    const episodeBatch = rowsPerStatement(8);
    for (let start = 0; start < episodes.length; start += episodeBatch) {
      await insertEpisodes(client, episodes.slice(start, start + episodeBatch));
    }
    const alertBatch = rowsPerStatement(14);
    for (let start = 0; start < alerts.length; start += alertBatch) {
      await insertAlerts(client, alerts.slice(start, start + alertBatch));
    }
  }

  const closed = episodes.filter((episode) => episode.closedAt !== null).length;
  console.log(
    `${symbol}: ${candles} candles, ${builder.volatilityRows().length} volatility rows, ` +
      `${episodes.length} episodes (${closed} closed), ${alerts.length} alerts` +
      `${dryRun ? ' (dry run)' : ''}`,
  );
}

const pool = new Pool({ connectionString: config.database.url });
const client = await pool.connect();
try {
  await client.query('SET synchronous_commit = off');
  for (const symbol of symbols) {
    await buildSymbol(client, symbol);
  }
} finally {
  client.release();
  await pool.end();
}
