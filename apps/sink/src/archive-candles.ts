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

/**
 * Parses a Binance Vision 1m kline CSV file. The archive uses the 12-column
 * layout: open_time, open, high, low, close, volume, close_time, quote_volume,
 * trades, taker_buy_base, taker_buy_quote, ignore.
 */
export function parseCandleCsv(content: string, symbol: Symbol, ingestTime = Date.now()): Kline[] {
  const rows: Kline[] = [];
  const lines = content.split(/\r?\n/);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]?.trim();
    if (!line) continue;

    const fields = line.split(',');
    if (fields.length < 11) {
      throw new Error(`Malformed CSV row ${index + 1}: expected 12 columns`);
    }

    const [openTime, open, high, low, close, volume, closeTime, quoteVolume, trades] = fields;
    const parsed = klineSchema.safeParse({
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
    });

    if (!parsed.success) {
      throw new Error(
        `Invalid CSV row ${index + 1}: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
      );
    }
    rows.push(parsed.data);
  }

  return rows;
}

/** Lists the per-symbol CSV files under either `<dir>/<symbol>/daily` or `<dir>`. */
export function listCandleCsvFiles(dir: string, symbol: Symbol): string[] {
  const nested = join(dir, symbol, 'daily');
  const candidate = (() => {
    try {
      return readdirSync(nested).length > 0 ? nested : dir;
    } catch {
      return dir;
    }
  })();

  return readdirSync(candidate)
    .filter((file) => file.startsWith(`${symbol}-1m-`) && file.endsWith('.csv'))
    .sort()
    .map((file) => join(candidate, file));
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
