import type { Kline } from '@volsentry/schemas';
import { normaliseRestKline } from './binance.js';

export interface KlineFetcherOptions {
  restUrl: string;
  symbol: string;
  startTime: number;
  endTime: number;
  now?: number;
  fetchImpl?: typeof fetch;
  pageLimit?: number;
}

export class KlineFetchError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'KlineFetchError';
  }
}

type RawRow = unknown[];

function buildUrl(options: KlineFetcherOptions, startTime: number): string {
  const url = new URL(options.restUrl);
  url.searchParams.set('symbol', options.symbol);
  url.searchParams.set('interval', '1m');
  url.searchParams.set('startTime', String(startTime));
  url.searchParams.set('endTime', String(options.endTime));
  url.searchParams.set('limit', String(options.pageLimit ?? 1000));
  return url.toString();
}

/**
 * Fetches closed 1m klines in ascending order, paging until the requested
 * interval is exhausted. Candles that are not closed yet are dropped.
 */
export async function fetchClosedKlines(options: KlineFetcherOptions): Promise<Kline[]> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now();
  const pageLimit = options.pageLimit ?? 1000;
  const klines: Kline[] = [];
  let cursor = Math.floor(options.startTime / 60_000) * 60_000;

  while (cursor <= options.endTime) {
    const response = await fetchImpl(buildUrl({ ...options, pageLimit }, cursor), {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      throw new KlineFetchError(
        `Binance REST ${response.status} for ${options.symbol}`,
        response.status,
      );
    }

    const body: unknown = await response.json();
    if (!Array.isArray(body) || body.length === 0) break;

    for (const row of body as RawRow[]) {
      const ingestTime = Date.now();
      const result = normaliseRestKline(options.symbol, row, ingestTime);
      if (result.kind === 'kline' && result.value.closeTime < now) {
        klines.push(result.value);
      }
    }

    if (body.length < pageLimit) break;

    const last = body[body.length - 1] as RawRow;
    const nextCursor = Number(last[0]) + 60_000;
    if (!Number.isFinite(nextCursor) || nextCursor <= cursor) break;
    cursor = nextCursor;
  }

  return klines;
}
