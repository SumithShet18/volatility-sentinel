import { describe, expect, it } from 'vitest';
import { plainUtcTime } from '../src/index.js';

describe('plain time', () => {
  it('writes a timestamp the way a person reads it', () => {
    expect(plainUtcTime('2026-12-10T13:49:59.999Z')).toBe('13:49 UTC on 10 December 2026');
  });

  it('keeps the original text when the timestamp cannot be read', () => {
    expect(plainUtcTime('not a date')).toBe('not a date');
  });

  it('never leaves an ISO timestamp in the text', () => {
    expect(plainUtcTime('2026-01-02T03:04:05.000Z')).not.toContain('2026-01-02');
  });
});
