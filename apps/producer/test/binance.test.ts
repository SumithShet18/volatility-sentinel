import { describe, expect, it } from 'vitest';
import { combinedStreamUrl, normaliseRestKline, normaliseStreamMessage } from '../src/binance.js';
import { fetchClosedKlines, KlineFetchError } from '../src/rest.js';

const INGEST = 1_652_000_000_000;
const SYMBOLS = ['BTCUSDT', 'ETHUSDT'];

function tradeFrame(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    stream: 'btcusdt@trade',
    data: {
      e: 'trade',
      s: 'BTCUSDT',
      t: 42,
      p: '30000.5',
      q: '0.01',
      m: false,
      E: INGEST - 10,
      ...overrides,
    },
  });
}

function klineFrame(closed: boolean): string {
  return JSON.stringify({
    stream: 'btcusdt@kline_1m',
    data: {
      e: 'kline',
      s: 'BTCUSDT',
      k: {
        t: 1_652_000_000_000,
        T: 1_652_000_059_999,
        o: '30000',
        h: '30100',
        l: '29900',
        c: '30050',
        v: '12.5',
        q: '375625',
        n: 88,
        x: closed,
      },
    },
  });
}

function restRow(openTime: number): unknown[] {
  return [
    openTime,
    '30000',
    '30100',
    '29900',
    '30050',
    '12.5',
    openTime + 59_999,
    '375625',
    88,
    '6',
    '187812',
    '0',
  ];
}

describe('combinedStreamUrl', () => {
  it('lists trade and kline streams for every symbol', () => {
    expect(combinedStreamUrl('wss://example.test/stream', SYMBOLS)).toBe(
      'wss://example.test/stream?streams=btcusdt@trade/btcusdt@kline_1m/ethusdt@trade/ethusdt@kline_1m',
    );
  });
});

describe('normaliseStreamMessage', () => {
  it('normalises a trade with derived quote quantity', () => {
    const result = normaliseStreamMessage(tradeFrame(), SYMBOLS, INGEST);
    expect(result.kind).toBe('trade');
    if (result.kind === 'trade') {
      expect(result.value.symbol).toBe('BTCUSDT');
      expect(result.value.tradeId).toBe('42');
      expect(result.value.quoteQuantity).toBeCloseTo(300.005, 8);
      expect(result.value.buyerIsMaker).toBe(false);
      expect(result.value.ingestTime).toBe(INGEST);
    }
  });

  it('normalises a closed kline and ignores open ones', () => {
    const closed = normaliseStreamMessage(klineFrame(true), SYMBOLS, INGEST);
    expect(closed.kind).toBe('kline');
    if (closed.kind === 'kline') {
      expect(closed.value.close).toBe(30050);
      expect(closed.value.isClosed).toBe(true);
    }

    expect(normaliseStreamMessage(klineFrame(false), SYMBOLS, INGEST)).toEqual({
      kind: 'ignored',
      reason: 'kline still open',
    });
  });

  it('ignores unknown symbols and streams', () => {
    expect(normaliseStreamMessage(tradeFrame({ s: 'DOGEUSDT' }), SYMBOLS, INGEST).kind).toBe(
      'ignored',
    );
    expect(normaliseStreamMessage(tradeFrame({ e: 'aggTrade' }), SYMBOLS, INGEST).kind).toBe(
      'ignored',
    );
  });

  it('reports malformed JSON and invalid prices', () => {
    expect(normaliseStreamMessage('{', SYMBOLS, INGEST).kind).toBe('invalid');
    expect(normaliseStreamMessage(tradeFrame({ p: '-1' }), SYMBOLS, INGEST).kind).toBe('invalid');
    expect(
      normaliseStreamMessage(JSON.stringify({ data: { e: 'trade' } }), SYMBOLS, INGEST).kind,
    ).toBe('ignored');
  });
});

describe('normaliseRestKline', () => {
  it('maps positional REST rows', () => {
    const result = normaliseRestKline('BTCUSDT', restRow(1_652_000_000_000), INGEST);
    expect(result.kind).toBe('kline');
    if (result.kind === 'kline') {
      expect(result.value.trades).toBe(88);
      expect(result.value.quoteVolume).toBe(375625);
    }
  });

  it('rejects malformed rows', () => {
    expect(normaliseRestKline('BTCUSDT', [1, 'x'], INGEST).kind).toBe('invalid');
  });
});

describe('fetchClosedKlines', () => {
  it('pages through REST results and drops unclosed candles', async () => {
    const start = Math.floor(1_652_000_000_000 / 60_000) * 60_000;
    const now = start + 5 * 60_000;
    const calls: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = new URL(String(input));
      calls.push(url.searchParams.get('startTime') ?? '');
      const cursor = Number(url.searchParams.get('startTime'));
      const rows = cursor === start ? [restRow(start), restRow(start + 60_000), restRow(now)] : [];
      return new Response(JSON.stringify(rows), { status: 200 });
    }) as typeof fetch;

    const klines = await fetchClosedKlines({
      restUrl: 'https://api.binance.test/api/v3/klines',
      symbol: 'BTCUSDT',
      startTime: start,
      endTime: now + 10 * 60_000,
      now,
      fetchImpl,
      pageLimit: 3,
    });

    expect(klines).toHaveLength(2);
    expect(klines.map((kline) => kline.openTime)).toEqual([start, start + 60_000]);
    expect(calls).toHaveLength(2);
  });

  it('throws on a non-OK response', async () => {
    const fetchImpl = (async () => new Response('rate limited', { status: 429 })) as typeof fetch;

    await expect(
      fetchClosedKlines({
        restUrl: 'https://api.binance.test/api/v3/klines',
        symbol: 'BTCUSDT',
        startTime: 0,
        endTime: 60_000,
        fetchImpl,
      }),
    ).rejects.toBeInstanceOf(KlineFetchError);
  });
});
