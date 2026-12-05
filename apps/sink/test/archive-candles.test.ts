import { describe, expect, it } from 'vitest';
import { filterCandles, normaliseEpochMs, parseCandleCsv } from '../src/archive-candles.js';

const microsecondCsv = [
  '1790812800000000,83623.59,83660.01,83578.00,83578.01,28.93519,1790812859999999,2419857.11,4552,14.59,1220287.66,0',
  '1790812860000000,83578.01,83578.01,83550.00,83557.25,12.74545,1790812919999999,1065006.09,1162,8.73,729518.29,0',
].join('\n');

describe('Binance archive parser', () => {
  it('normalises millisecond and microsecond epochs', () => {
    expect(normaliseEpochMs('1652050500000')).toBe(1_652_050_500_000);
    expect(normaliseEpochMs('1790812800000000')).toBe(1_790_812_800_000);
    expect(() => normaliseEpochMs('nope')).toThrow(/Invalid epoch/);
  });

  it('parses a kline CSV into validated candles', () => {
    const candles = parseCandleCsv(microsecondCsv, 'BTCUSDT', 1_790_812_900_000);

    expect(candles).toHaveLength(2);
    expect(candles[0]?.openTime).toBe(1_790_812_800_000);
    expect(candles[0]?.closeTime).toBe(1_790_812_859_999);
    expect(candles[0]?.close).toBe(83578.01);
    expect(candles[0]?.quoteVolume).toBe(2419857.11);
    expect(candles[1]?.trades).toBe(1162);
  });

  it('rejects malformed rows with the line number', () => {
    expect(() => parseCandleCsv('1,2,3', 'BTCUSDT')).toThrow(/row 1/);
    expect(() => parseCandleCsv('bad,row,here', 'BTCUSDT')).toThrow(/row 1/);
  });

  it('filters rows to a half-open close-time window', () => {
    const candles = parseCandleCsv(microsecondCsv, 'BTCUSDT');
    const from = new Date(candles[0]?.closeTime ?? 0);
    const to = new Date(candles[1]?.closeTime ?? 0);

    expect(filterCandles(candles, from, to)).toHaveLength(1);
    expect(filterCandles(candles, undefined, undefined)).toHaveLength(2);
  });
});
