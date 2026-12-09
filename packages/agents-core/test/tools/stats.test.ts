import { describe, expect, it } from 'vitest';
import {
  alignedCorrelation,
  clamp,
  logReturns,
  mean,
  median,
  minutesBetween,
  pearson,
  percentile,
  rankPercentile,
  round,
  sampleStd,
  toIso,
  toIsoOrNull,
} from '../../src/tools/stats.js';

describe('descriptive statistics', () => {
  it('clamps, rounds away negative zero and reports an empty mean as NaN', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-1, 0, 10)).toBe(0);
    expect(clamp(11, 0, 10)).toBe(10);
    expect(round(1.2345, 2)).toBe(1.23);
    expect(Object.is(round(-0.0001, 0), 0)).toBe(true);
    expect(mean([])).toBeNaN();
    expect(mean([1, 2, 3])).toBe(2);
  });

  it('returns null sample standard deviation below two observations', () => {
    expect(sampleStd([])).toBeNull();
    expect(sampleStd([1])).toBeNull();
    expect(sampleStd([1, 3])).toBeCloseTo(Math.SQRT2);
  });

  it('interpolates percentiles and clamps the requested rank', () => {
    expect(percentile([], 50)).toBeNull();
    expect(percentile([1, 2, 3, 4], 0)).toBe(1);
    expect(percentile([1, 2, 3, 4], 100)).toBe(4);
    expect(percentile([1, 2, 3, 4], 50)).toBe(2.5);
    expect(percentile([1, 2, 3, 4], -10)).toBe(1);
    expect(percentile([1, 2, 3, 4], 110)).toBe(4);
    expect(rankPercentile([], 3)).toBeNull();
    expect(rankPercentile([1, 2, 3, 4], 3)).toBe(75);
  });

  it('computes odd and even medians', () => {
    expect(median([])).toBeNull();
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });
});

describe('return series helpers', () => {
  it('skips non-positive closes and leaves gaps as gaps', () => {
    expect(logReturns([])).toEqual([]);
    expect(
      logReturns([
        { at: 1, close: 100 },
        { at: 2, close: 110 },
        { at: 3, close: 0 },
        { at: 4, close: 121 },
      ]),
    ).toEqual([{ at: 2, value: Math.log(1.1) }]);
    expect(
      logReturns([
        { at: 1, close: -1 },
        { at: 2, close: 100 },
      ]),
    ).toEqual([]);
  });

  it('returns null for mismatched or degenerate correlations', () => {
    expect(pearson([1, 2], [1])).toBeNull();
    expect(pearson([1], [1])).toBeNull();
    expect(pearson([1, 1, 1], [1, 2, 3])).toBeNull();
    expect(pearson([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
  });

  it('aligns observations before correlating', () => {
    const left = [
      { at: 1, value: 1 },
      { at: 2, value: 2 },
      { at: 3, value: 3 },
    ];
    const right = [
      { at: 1, value: 2 },
      { at: 2, value: 4 },
      { at: 4, value: 9 },
    ];

    expect(alignedCorrelation(left, [])).toEqual({ correlation: null, samples: 0 });
    expect(alignedCorrelation(left, [{ at: 1, value: 1 }])).toEqual({
      correlation: null,
      samples: 1,
    });
    expect(alignedCorrelation(left, right)).toEqual({ correlation: 1, samples: 2 });
  });
});

describe('timestamp helpers', () => {
  it('normalises Date and string timestamps', () => {
    const date = new Date('2022-11-09T12:00:00.000Z');
    expect(toIso(date)).toBe('2022-11-09T12:00:00.000Z');
    expect(toIso('2022-11-09T12:00:00.000Z')).toBe('2022-11-09T12:00:00.000Z');
    expect(toIsoOrNull(null)).toBeNull();
    expect(toIsoOrNull(date)).toBe('2022-11-09T12:00:00.000Z');
  });

  it('never reports negative whole minutes', () => {
    expect(minutesBetween('2022-11-09T10:00:00.000Z', '2022-11-09T12:30:00.000Z')).toBe(150);
    expect(minutesBetween('2022-11-09T12:00:00.000Z', '2022-11-09T10:00:00.000Z')).toBe(0);
  });
});
