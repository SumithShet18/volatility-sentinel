import { describe, expect, it } from 'vitest';
import {
  MINUTE_MS,
  mean,
  nextEwma,
  parkinsonVolatility,
  realizedVolatility,
  sampleStd,
  volumeRatio,
} from '../src/features.js';
import { BASE_TIME, buildKlines } from './helpers.js';

describe('sampleStd', () => {
  it('uses the sample denominator', () => {
    expect(sampleStd([1, 2, 3, 4])).toBeCloseTo(Math.sqrt(5 / 3), 12);
    expect(sampleStd([2, 2, 2])).toBe(0);
    expect(sampleStd([1])).toBeNull();
  });

  it('computes a plain mean', () => {
    expect(mean([1, 2, 3])).toBe(2);
  });
});

describe('realizedVolatility', () => {
  it('recovers a constant log return', () => {
    const closes = new Map<number, number>();
    for (let index = 0; index <= 5; index += 1) {
      closes.set(BASE_TIME + index * MINUTE_MS, Math.exp(index));
    }

    expect(realizedVolatility(closes, BASE_TIME + 5 * MINUTE_MS, 5, 0.8)).toBeCloseTo(0, 12);
  });

  it('never forms a return across a missing minute', () => {
    const closes = new Map<number, number>([
      [BASE_TIME, 1],
      [BASE_TIME + MINUTE_MS, 2],
      [BASE_TIME + 3 * MINUTE_MS, 101],
      [BASE_TIME + 4 * MINUTE_MS, 102],
      [BASE_TIME + 5 * MINUTE_MS, 103],
    ]);

    expect(realizedVolatility(closes, BASE_TIME + 5 * MINUTE_MS, 5, 0.8)).toBeNull();
  });

  it('accepts a window with an acceptable number of gaps', () => {
    const closes = new Map<number, number>();
    for (let index = 0; index <= 20; index += 1) {
      closes.set(BASE_TIME + index * MINUTE_MS, Math.exp(index * 0.001));
    }
    closes.delete(BASE_TIME + 3 * MINUTE_MS);

    const value = realizedVolatility(closes, BASE_TIME + 20 * MINUTE_MS, 20, 0.8);
    expect(value).not.toBeNull();
  });

  it('rejects a window below the valid fraction', () => {
    const closes = new Map<number, number>([
      [BASE_TIME, 100],
      [BASE_TIME + 20 * MINUTE_MS, 110],
    ]);

    expect(realizedVolatility(closes, BASE_TIME + 20 * MINUTE_MS, 20, 0.8)).toBeNull();
  });
});

describe('nextEwma', () => {
  it('seeds from the absolute return and applies the RiskMetrics recursion', () => {
    const seeded = nextEwma(null, 0.01, 0.94, false);
    expect(seeded).toBeCloseTo(0.01, 12);

    const next = nextEwma(seeded, 0.02, 0.94, true);
    expect(next).toBeCloseTo(Math.sqrt(0.94 * 0.01 ** 2 + 0.06 * 0.02 ** 2), 12);
  });

  it('restarts after a gap', () => {
    expect(nextEwma(0.5, 0.02, 0.94, false)).toBeCloseTo(0.02, 12);
  });
});

describe('parkinsonVolatility', () => {
  it('matches the hand-computed estimator', () => {
    const candles = buildKlines(new Array(15).fill(100)).map((candle) => ({
      ...candle,
      high: 110,
      low: 100,
    }));
    const map = new Map(candles.map((candle) => [candle.openTime, candle]));
    const expected = Math.sqrt(Math.log(1.1) ** 2 / (4 * Math.log(2)));

    const value = parkinsonVolatility(map, BASE_TIME + 14 * MINUTE_MS, 15, 0.8);
    expect(value).toBeCloseTo(expected, 12);
  });

  it('returns null when the window is too sparse', () => {
    const candles = buildKlines([100]);
    const map = new Map(candles.map((candle) => [candle.openTime, candle]));
    expect(parkinsonVolatility(map, BASE_TIME, 15, 0.8)).toBeNull();
  });
});

describe('volumeRatio', () => {
  it('divides current volume by the trailing mean', () => {
    const quotes = new Map<number, number>();
    for (let index = 0; index <= 60; index += 1) {
      quotes.set(BASE_TIME + index * MINUTE_MS, index === 60 ? 200 : 100);
    }

    expect(volumeRatio(quotes, BASE_TIME + 60 * MINUTE_MS, 60, 0.8)).toBeCloseTo(2, 12);
  });

  it('returns null when too few trailing minutes exist', () => {
    const quotes = new Map<number, number>();
    for (let index = 0; index <= 40; index += 1) {
      quotes.set(BASE_TIME + index * MINUTE_MS, 100);
    }

    expect(volumeRatio(quotes, BASE_TIME + 40 * MINUTE_MS, 60, 0.8)).toBeNull();
  });
});
