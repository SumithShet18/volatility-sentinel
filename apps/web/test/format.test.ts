import { describe, expect, it } from 'vitest';
import {
  EM_DASH,
  formatBp,
  formatCompact,
  formatDate,
  formatNumber,
  formatPercent,
  formatPrice,
  formatRelative,
  formatTimestamp,
  formatZ,
  humanizeTimestamps,
  toIsoOrUndefined,
} from '../src/lib/format';

describe('format helpers', () => {
  it('shows a dash for a missing number instead of zero', () => {
    expect(formatPrice(null, 'BTCUSDT')).toBe(EM_DASH);
    expect(formatBp(undefined)).toBe(EM_DASH);
    expect(formatPercent(Number.NaN)).toBe(EM_DASH);
    expect(formatZ(null)).toBe(EM_DASH);
    expect(formatNumber(undefined)).toBe(EM_DASH);
    expect(formatCompact(null)).toBe(EM_DASH);
  });

  it('formats a price with the precision of the asset', () => {
    expect(formatPrice(1234.5, 'BTCUSDT')).toBe('1,234.50');
    expect(formatPrice(1234.5678, 'SOLUSDT')).toBe('1,234.568');
  });

  it('formats basis points and percentages', () => {
    expect(formatBp(0.0123)).toBe('123.00 bp');
    expect(formatPercent(0.05)).toBe('+5.0%');
    expect(formatPercent(-0.05)).toBe('-5.0%');
    expect(formatPercent(5, 1, true)).toBe('+5.0%');
  });

  it('formats a z-score with its unit', () => {
    expect(formatZ(3.456)).toBe('+3.46σ');
    expect(formatZ(-1)).toBe('-1.00σ');
  });

  it('formats a timestamp in UTC', () => {
    expect(formatTimestamp('2026-10-01T12:34:56.000Z')).toBe('01 Oct 2026, 12:34:56');
    expect(formatTimestamp('2026-10-01T12:34:56.000Z', false)).toBe('12:34:56');
    expect(formatDate('2026-10-01T12:34:56.000Z')).toBe('2026-10-01');
    expect(formatTimestamp('not-a-date')).toBe(EM_DASH);
  });

  it('formats a relative time', () => {
    const now = Date.parse('2026-10-01T12:00:00.000Z');
    expect(formatRelative('2026-10-01T11:59:30.000Z', now)).toBe('30s ago');
    expect(formatRelative('2026-10-01T11:30:00.000Z', now)).toBe('30m ago');
    expect(formatRelative('2026-10-01T09:00:00.000Z', now)).toBe('3h ago');
    expect(formatRelative('2026-09-29T12:00:00.000Z', now)).toBe('2d ago');
    expect(formatRelative(null, now)).toBe(EM_DASH);
  });

  it('converts a date input to an ISO string', () => {
    expect(toIsoOrUndefined('2026-10-01T12:00:00.000Z')).toBe('2026-10-01T12:00:00.000Z');
    expect(toIsoOrUndefined('')).toBeUndefined();
    expect(toIsoOrUndefined('nonsense')).toBeUndefined();
  });

  it('writes a stored ISO timestamp in a headline as plain words', () => {
    expect(humanizeTimestamps('SOLUSDT High volatility at 2026-12-10T13:49:59.999Z')).toBe(
      'SOLUSDT High volatility at 13:49 UTC on 10 December 2026',
    );
    expect(humanizeTimestamps('No timestamp here')).toBe('No timestamp here');
    expect(humanizeTimestamps('2022-12-30T14:54:59Z closed')).toBe(
      '14:54 UTC on 30 December 2022 closed',
    );
  });
});
