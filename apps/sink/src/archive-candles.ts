import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { klineSchema, type Kline, type Symbol } from '@volsentry/schemas';

/**
 * Binance Vision switched kline timestamps from milliseconds to microseconds.
 * Values above this threshold are treated as microseconds and scaled down.
 */
const MICROSECOND_THRESHOLD = 100_000_000_000_000;

export function normaliseEpochMs(value: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid epoch value: ${value}`);
  }
  return parsed >= MICROSECOND_THRESHOLD ? Math.floor(parsed / 1000) : parsed;
}

export interface ParsedCandleCsv {
  rows: Kline[];
  skippedPlaceholders: number;
}

/**
 * Parses a Binance Vision 1m kline CSV file. The archive uses the 12-column
 * layout: open_time, open, high, low, close, volume, close_time, quote_volume,
 * trades, taker_buy_base, taker_buy_quote, ignore.
 *
 * Binance occasionally publishes a zero-volume placeholder with a corrupt
 * close time during an outage (for example BTCUSDT-1m-2020-12.csv). Those rows
 * are not candles; they are skipped and counted so the surrounding gap stays a
 * gap. Any invalid row that actually contains trades still fails the import.
 */
export function parseCandleCsvDetailed(
  content: string,
  symbol: Symbol,
  ingestTime = Date.now(),
): ParsedCandleCsv {
  const rows: Kline[] = [];
  let skippedPlaceholders = 0;
  const lines = content.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]?.trim();
    if (!line) continue;

    const fields = line.split(',');
    if (fields.length < 11) {
      throw new Error(`Malformed CSV row ${index + 1}: expected 12 columns`);
    }

    const [openTime, open, high, low, close, volume, closeTime, quoteVolume, trades] = fields;
    const candidate = {
      symbol,
      openTime: normaliseEpochMs(openTime ?? ''),
      closeTime: normaliseEpochMs(closeTime ?? ''),
      open: Number(open),
      high: Number(high),
      low: Number(low),
      close: Number(close),
      volume: Number(volume),
      quoteVolume: Number(quoteVolume),
      trades: Number(trades),
      isClosed: true,
      ingestTime,
    };
    const parsed = klineSchema.safeParse(candidate);

    if (!parsed.success) {
      if (candidate.volume === 0 && candidate.trades === 0) {
        skippedPlaceholders += 1;
        continue;
      }
      throw new Error(
        `Invalid CSV row ${index + 1}: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
      );
    }
    rows.push(parsed.data);
  }

  return { rows, skippedPlaceholders };
}

export function parseCandleCsv(content: string, symbol: Symbol, ingestTime = Date.now()): Kline[] {
  return parseCandleCsvDetailed(content, symbol, ingestTime).rows;
}

function listCsvFiles(candidate: string, pattern: RegExp): string[] {
  try {
    return readdirSync(candidate)
      .filter((file) => pattern.test(file))
      .sort()
      .map((file) => join(candidate, file));
  } catch {
    return [];
  }
}

/**
 * Lists per-symbol CSV files. The Binance Vision download used here keeps
 * monthly files at `<dir>/<symbol>/` and an Oct-2026 `daily/` subset; `daily`
 * wins only when it actually contains files, matching the historical layout.
 */
export function listCandleCsvFiles(dir: string, symbol: Symbol): string[] {
  const pattern = new RegExp(`^${symbol}-1m-.+\\.csv$`);
  for (const candidate of [join(dir, symbol, 'daily'), dir, join(dir, symbol)]) {
    const files = listCsvFiles(candidate, pattern);
    if (files.length > 0) return files;
  }
  return [];
}

const MONTHLY_FILE = /-1m-(\d{4})-(\d{2})\.csv$/;

/**
 * Lists monthly `SYMBOL-1m-YYYY-MM.csv` files intersecting the half-open
 * `[from, to)` close-time window. Daily files and zips are intentionally
 * excluded: the 2020–2022 archive is monthly, and mixing the Oct-2026 daily
 * subset into a historical import would duplicate candles with a different
 * file-hash provenance.
 */
export function listMonthlyCandleCsvFiles(
  dir: string,
  symbol: Symbol,
  from?: Date,
  to?: Date,
): string[] {
  const pattern = new RegExp(`^${symbol}-1m-\\d{4}-\\d{2}\\.csv$`);
  const files = [...listCsvFiles(join(dir, symbol), pattern), ...listCsvFiles(dir, pattern)];

  return files.filter((file) => {
    const match = MONTHLY_FILE.exec(file);
    if (!match) return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
      return false;
    }
    const monthStart = Date.UTC(year, month - 1, 1);
    const monthEnd = Date.UTC(year, month, 1);
    if (from && monthEnd <= from.getTime()) return false;
    if (to && monthStart >= to.getTime()) return false;
    return true;
  });
}

export function readCandleFile(path: string, symbol: Symbol): Kline[] {
  return parseCandleCsv(readFileSync(path, 'utf8'), symbol);
}

/** Keeps rows whose close time falls in [from, to). */
export function filterCandles(rows: readonly Kline[], from?: Date, to?: Date): Kline[] {
  return rows.filter((row) => {
    if (from && row.closeTime < from.getTime()) return false;
    if (to && row.closeTime >= to.getTime()) return false;
    return true;
  });
}
