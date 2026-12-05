import { describe, expect, it } from 'vitest';
import type { Candle } from '../src/lib/api';
import { formatBp, formatPercent, formatPrice, formatZ } from '../src/lib/format';
import {
  correlationMatrix,
  drawdownSeries,
  forwardReturns,
  normaliseSeries,
  realizedVolatility,
  summariseCandles,
  volatilityHeatmap,
} from '../src/lib/series';

function candle(openTime: number, close: number, symbol: Candle['symbol'] = 'BTCUSDT'): Candle {
  return {
    symbol,
    openTime,
    closeTime: openTime + 59_999,
    open: close,
    high: close,
    low: close,
    close,
    volume: 1,
    quoteVolume: close,
    trades: 1,
    source: 'archive',
  };
}

const base = Date.UTC(2026, 9, 1, 0, 0, 0);
const minute = 60_000;

describe('formatters', () => {
  it('formats volatility, prices, z-scores and percentages', () => {
    expect(formatBp(0.0015)).toBe('15.00 bp');
    expect(formatBp(null)).toBe('—');
    expect(formatPrice(83578.01, 'BTCUSDT')).toBe('83,578.01');
    expect(formatZ(-1.234)).toBe('-1.23σ');
    expect(formatPercent(0.0123)).toBe('+1.2%');
    expect(formatPercent(-0.5, 2)).toBe('-50.00%');
  });
});

describe('realized volatility', () => {
  it('returns zero for a flat series once the window fills', () => {
    const rows = Array.from({ length: 20 }, (_, index) => candle(base + index * minute, 100));
    const points = realizedVolatility(rows, 15);
    const mature = points.filter((point) => point.volatility !== null);
    expect(mature).toHaveLength(points.length - 14);
    expect(mature[0]?.volatility).toBeCloseTo(0, 10);
  });

  it('reports a positive estimate when returns move', () => {
    const rows = Array.from({ length: 20 }, (_, index) =>
      candle(base + index * minute, 100 * (index % 2 === 0 ? 1 : 1.01)),
    );
    const points = realizedVolatility(rows, 15);
    const last = points[points.length - 1];
    expect(last?.volatility).toBeGreaterThan(0);
    expect(last?.close).toBeGreaterThan(0);
    expect(points[0]?.volatility).toBeNull();
  });
});

describe('comparison helpers', () => {
  it('normalises each series to 100 at its first close', () => {
    const rows = normaliseSeries({
      BTCUSDT: [candle(base, 100), candle(base + minute, 110)],
      ETHUSDT: [candle(base, 50, 'ETHUSDT'), candle(base + minute, 45, 'ETHUSDT')],
    });

    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ BTCUSDT: 100, ETHUSDT: 100 });
    expect(rows[1]?.BTCUSDT).toBeCloseTo(110);
    expect(rows[1]?.ETHUSDT).toBeCloseTo(90);
  });
});

describe('event study helper', () => {
  it('computes forward returns at 1h, 4h and 24h', () => {
    const rows = [
      candle(base, 100),
      candle(base + 60 * minute, 101),
      candle(base + 240 * minute, 104),
      candle(base + 1440 * minute, 96),
    ];
    const returns = forwardReturns(rows, new Date(base).toISOString());

    expect(returns.entry).toBe(100);
    expect(returns.h1).toBeCloseTo(1);
    expect(returns.h4).toBeCloseTo(4);
    expect(returns.h24).toBeCloseTo(-4);
  });

  it('returns nulls when no candle covers the event', () => {
    const returns = forwardReturns([], new Date(base).toISOString());
    expect(returns).toEqual({ entry: null, h1: null, h4: null, h24: null });
  });
});

describe('candle summary', () => {
  it('summarises an empty series', () => {
    expect(summariseCandles([])).toEqual({
      rows: 0,
      first: null,
      last: null,
      minClose: null,
      maxClose: null,
      maxAbsReturn: null,
    });
  });

  it('summarises range and the largest one-minute move', () => {
    const summary = summariseCandles([
      candle(base, 100),
      candle(base + minute, 105),
      candle(base + 2 * minute, 99),
    ]);

    expect(summary.rows).toBe(3);
    expect(summary.minClose).toBe(99);
    expect(summary.maxClose).toBe(105);
    expect(summary.maxAbsReturn).toBeCloseTo(0.06);
  });
});

describe('heatmap', () => {
  it('buckets returns by UTC day and hour', () => {
    const rows = Array.from({ length: 6 }, (_, index) =>
      candle(base + index * minute, index % 2 === 0 ? 100 : 101),
    );
    const heatmap = volatilityHeatmap(rows);

    expect(heatmap.samples).toBe(5);
    expect(heatmap.rows).toHaveLength(7);
    expect(heatmap.columns).toHaveLength(24);
    const row = heatmap.matrix[(new Date(base).getUTCDay() + 6) % 7];
    expect(row?.some((value) => value !== null)).toBe(true);
  });
});

describe('drawdown', () => {
  it('tracks peak-to-trough decline', () => {
    const { maxDrawdown, points } = drawdownSeries([
      candle(base, 100),
      candle(base + minute, 120),
      candle(base + 2 * minute, 90),
      candle(base + 3 * minute, 96),
    ]);

    expect(points).toHaveLength(4);
    expect(maxDrawdown).toBeCloseTo(-0.25);
    expect(points[2]?.drawdown).toBeCloseTo(-0.25);
    expect(points[3]?.drawdown).toBeCloseTo(-0.2);
  });
});

describe('correlation matrix', () => {
  it('is 1 for identical returns and negative for opposite returns', () => {
    const identical = correlationMatrix({
      BTCUSDT: [candle(base, 100), candle(base + minute, 101), candle(base + 2 * minute, 102)],
      ETHUSDT: [
        candle(base, 10, 'ETHUSDT'),
        candle(base + minute, 10.1, 'ETHUSDT'),
        candle(base + 2 * minute, 10.2, 'ETHUSDT'),
      ],
    });
    expect(identical.matrix[0]?.[1]).toBeCloseTo(1);

    const opposite = correlationMatrix({
      BTCUSDT: [
        candle(base, 100),
        candle(base + minute, 100 * Math.exp(0.01)),
        candle(base + 2 * minute, 100 * Math.exp(0.03)),
      ],
      SOLUSDT: [
        candle(base, 100, 'SOLUSDT'),
        candle(base + minute, 100 * Math.exp(-0.01), 'SOLUSDT'),
        candle(base + 2 * minute, 100 * Math.exp(-0.03), 'SOLUSDT'),
      ],
    });
    expect(opposite.matrix[0]?.[1]).toBeCloseTo(-1);
  });

  it('returns null when assets have no overlapping returns', () => {
    const result = correlationMatrix({
      BTCUSDT: [candle(base, 100), candle(base + minute, 101)],
      ETHUSDT: [
        candle(base + 10 * minute, 10, 'ETHUSDT'),
        candle(base + 11 * minute, 11, 'ETHUSDT'),
      ],
    });
    expect(result.matrix[0]?.[1]).toBeNull();
  });
});
