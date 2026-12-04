import { describe, expect, it } from 'vitest';
import { RollingBaseline } from '../src/baseline.js';
import { MINUTE_MS } from '../src/features.js';
import { BASE_TIME } from './helpers.js';

function seeded(values: readonly number[], spacingMinutes = 15): RollingBaseline {
  const baseline = new RollingBaseline(60, 4, 2, 0.1);
  values.forEach((value, index) => {
    baseline.add(BASE_TIME + index * spacingMinutes * MINUTE_MS, value);
  });
  return baseline;
}

describe('RollingBaseline', () => {
  it('computes mean, sample std and empirical percentile', () => {
    const baseline = seeded([1, 2, 3, 4]);
    const stats = baseline.stats(BASE_TIME + 45 * MINUTE_MS);

    expect(stats).not.toBeNull();
    expect(stats!.count).toBe(4);
    expect(stats!.mean).toBe(2.5);
    expect(stats!.std).toBeCloseTo(Math.sqrt(5 / 3), 12);
    expect(stats!.effectiveStd).toBeCloseTo(Math.sqrt(5 / 3), 12);
    expect(stats!.percentile(3)).toBe(75);
  });

  it('applies the standard-deviation floor', () => {
    const baseline = seeded([1, 1.001, 0.999, 1]);
    const stats = baseline.stats(BASE_TIME + 45 * MINUTE_MS);

    expect(stats!.effectiveStd).toBeCloseTo(0.1, 12);
  });

  it('drops samples older than the rolling window', () => {
    const baseline = seeded([1, 2, 3, 4]);
    const stats = baseline.stats(BASE_TIME + 61 * MINUTE_MS);

    expect(stats!.count).toBe(3);
  });

  it('waits for the minimum sample count', () => {
    const baseline = seeded([1]);
    expect(baseline.stats(BASE_TIME + 15 * MINUTE_MS)).toBeNull();
    expect(baseline.count(BASE_TIME + 15 * MINUTE_MS)).toBe(1);
  });

  it('caps the retained point count', () => {
    const baseline = new RollingBaseline(1440, 4, 2, 0.1);
    for (let index = 0; index < 8; index += 1) {
      baseline.add(BASE_TIME + index * 15 * MINUTE_MS, index + 1);
    }

    expect(baseline.count(BASE_TIME + 7 * 15 * MINUTE_MS)).toBe(4);
  });
});
