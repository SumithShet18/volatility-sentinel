import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { loadConfig } from '@volsentry/config';
import {
  renderDataQualityReport,
  type DataQualityReport,
  type MonthQuality,
  type SymbolQuality,
} from './data-quality.js';

const MINUTE_MS = 60_000;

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
const outPath =
  argument('out') ??
  fileURLToPath(new URL('../../../docs/data-quality-report.md', import.meta.url));
const verificationPath =
  argument('verification') ??
  fileURLToPath(
    new URL('../../../eval/results/archive-manifest-verification.json', import.meta.url),
  );

interface MonthRow {
  symbol: string;
  month: string;
  rows: string;
  zero_volume: string;
  gap_events: string;
  max_gap_minutes: string;
  missing_minutes: string;
  first_open_time: string;
  last_open_time: string;
}

interface SymbolRow {
  symbol: string;
  rows: string;
  duplicate_open_times: string;
  manifest_rows: string;
}

const pool = new Pool({ connectionString: config.database.url });

const monthResult = await pool.query<MonthRow>(
  `WITH bounds AS (
     SELECT $1::bigint AS from_ms, $2::bigint AS to_ms
   ),
   ordered AS (
     SELECT c.symbol,
            c.open_time,
            c.volume,
            c.quote_volume,
            lag(c.open_time) OVER (PARTITION BY c.symbol ORDER BY c.open_time) AS previous_open_time
       FROM candles c, bounds
      WHERE c.source = 'archive'
        AND c.open_time >= bounds.from_ms
        AND c.open_time < bounds.to_ms
   )
   SELECT o.symbol,
          to_char(to_timestamp(o.open_time / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM') AS month,
          count(*)::text AS rows,
          count(*) FILTER (WHERE o.volume = 0 OR o.quote_volume = 0)::text AS zero_volume,
          count(*) FILTER (
            WHERE o.previous_open_time IS NOT NULL
              AND o.open_time - o.previous_open_time > 60000
          )::text AS gap_events,
          coalesce(max((o.open_time - o.previous_open_time - 60000) / 60000), 0)::text AS max_gap_minutes,
          coalesce(
            sum(greatest(o.open_time - o.previous_open_time - 60000, 0) / 60000)
              FILTER (WHERE o.previous_open_time IS NOT NULL),
            0
          )::text AS missing_minutes,
          min(o.open_time)::text AS first_open_time,
          max(o.open_time)::text AS last_open_time
     FROM ordered o
    GROUP BY o.symbol,
             to_char(to_timestamp(o.open_time / 1000.0) AT TIME ZONE 'UTC', 'YYYY-MM')
    ORDER BY o.symbol, month`,
  [from.getTime(), to.getTime()],
);

const symbolResult = await pool.query<SymbolRow>(
  `WITH bounds AS (
     SELECT $1::bigint AS from_ms, $2::bigint AS to_ms
   ),
   stored AS (
     SELECT c.symbol, c.open_time, c.ts
       FROM candles c, bounds
      WHERE c.source = 'archive'
        AND c.open_time >= bounds.from_ms
        AND c.open_time < bounds.to_ms
   ),
   duplicates AS (
     SELECT symbol, count(*)::text AS duplicate_open_times
       FROM (
         SELECT symbol, open_time FROM stored GROUP BY symbol, open_time HAVING count(*) > 1
       ) repeated
      GROUP BY symbol
   ),
   manifest AS (
     SELECT symbol, sum(row_count)::text AS manifest_rows
       FROM archive_files
      WHERE last_close_time >= $3::timestamptz
        AND first_open_time < $4::timestamptz
      GROUP BY symbol
   )
   SELECT s.symbol,
          count(*)::text AS rows,
          coalesce(d.duplicate_open_times, '0')::text AS duplicate_open_times,
          coalesce(m.manifest_rows, '0')::text AS manifest_rows
     FROM stored s
     LEFT JOIN duplicates d ON d.symbol = s.symbol
     LEFT JOIN manifest m ON m.symbol = s.symbol
    GROUP BY s.symbol, d.duplicate_open_times, m.manifest_rows
    ORDER BY s.symbol`,
  [from.getTime(), to.getTime(), from.toISOString(), to.toISOString()],
);

await pool.end();

function monthBounds(month: string): { start: number; end: number } {
  const [year, monthIndex] = month.split('-').map(Number);
  return {
    start: Date.UTC(year!, monthIndex! - 1, 1),
    end: Date.UTC(year!, monthIndex!, 1),
  };
}

const months: MonthQuality[] = monthResult.rows.map((row) => {
  const bounds = monthBounds(row.month);
  return {
    symbol: row.symbol,
    month: row.month,
    rows: Number(row.rows),
    expectedMinutes: Math.max(
      0,
      Math.floor((Math.min(bounds.end, to.getTime()) - bounds.start) / MINUTE_MS),
    ),
    missingMinutes: Number(row.missing_minutes),
    gapEvents: Number(row.gap_events),
    maxGapMinutes: Number(row.max_gap_minutes),
    zeroVolumeMinutes: Number(row.zero_volume),
    firstCandle: new Date(Number(row.first_open_time)).toISOString(),
    lastCandle: new Date(Number(row.last_open_time)).toISOString(),
  };
});

// The first month of a symbol starts at its first stored candle, not at the
// calendar month boundary, so the denominator must use the same start.
const firstOpenBySymbol = new Map<string, number>();
for (const month of months) {
  const current = firstOpenBySymbol.get(month.symbol);
  const first = Date.parse(month.firstCandle);
  if (current === undefined || first < current) firstOpenBySymbol.set(month.symbol, first);
}
for (const month of months) {
  const bounds = monthBounds(month.month);
  const firstOpenTime = firstOpenBySymbol.get(month.symbol) ?? bounds.start;
  const start = Math.max(bounds.start, firstOpenTime);
  month.expectedMinutes = Math.max(
    0,
    Math.floor((Math.min(bounds.end, to.getTime()) - start) / MINUTE_MS),
  );
}

const symbols: SymbolQuality[] = symbolResult.rows.map((row) => {
  const symbolMonths = months.filter((month) => month.symbol === row.symbol);
  const firstOpenTime = firstOpenBySymbol.get(row.symbol) ?? 0;
  const lastOpenTime = symbolMonths.length > 0 ? Date.parse(symbolMonths.at(-1)!.lastCandle) : 0;
  const expectedMinutes =
    firstOpenTime > 0 ? Math.floor((lastOpenTime - firstOpenTime) / MINUTE_MS) + 1 : 0;
  return {
    symbol: row.symbol,
    firstCandle: symbolMonths[0]?.firstCandle ?? '',
    lastCandle: symbolMonths.at(-1)?.lastCandle ?? '',
    rows: Number(row.rows),
    expectedMinutes,
    missingMinutes: symbolMonths.reduce((total, month) => total + month.missingMinutes, 0),
    gapEvents: symbolMonths.reduce((total, month) => total + month.gapEvents, 0),
    maxGapMinutes: symbolMonths.reduce((max, month) => Math.max(max, month.maxGapMinutes), 0),
    zeroVolumeMinutes: symbolMonths.reduce((total, month) => total + month.zeroVolumeMinutes, 0),
    duplicateOpenTimes: Number(row.duplicate_open_times),
    manifestRows: Number(row.manifest_rows),
  };
});

let archiveFiles = 0;
let verifiedFiles = 0;
if (existsSync(verificationPath)) {
  const verification = JSON.parse(readFileSync(verificationPath, 'utf8')) as {
    files: number;
    verified: number;
  };
  archiveFiles = verification.files;
  verifiedFiles = verification.verified;
}

const report: DataQualityReport = {
  generatedAt: new Date().toISOString(),
  from: from.toISOString(),
  to: to.toISOString(),
  archiveFiles,
  verifiedFiles,
  symbols,
  months,
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, renderDataQualityReport(report), 'utf8');

console.log(
  `wrote ${outPath}: ${symbols.length} symbol(s), ${months.length} symbol-month(s), ` +
    `${archiveFiles} archive file(s), ${verifiedFiles} verified`,
);
