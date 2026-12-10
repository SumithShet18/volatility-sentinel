import { describe, expect, it } from 'vitest';
import { parsePostgresDurationMs } from '../../src/tools/db.js';

describe('parsePostgresDurationMs', () => {
  it('parses the unit form Postgres returns for statement_timeout', () => {
    expect(parsePostgresDurationMs('8s')).toBe(8_000);
    expect(parsePostgresDurationMs('8000ms')).toBe(8_000);
    expect(parsePostgresDurationMs('1min')).toBe(60_000);
    expect(parsePostgresDurationMs('1.5s')).toBe(1_500);
    expect(parsePostgresDurationMs('8s 500ms')).toBe(8_500);
    expect(parsePostgresDurationMs('0')).toBe(0);
  });

  it('refuses an unparseable value instead of guessing', () => {
    expect(parsePostgresDurationMs('fast')).toBeNull();
    expect(parsePostgresDurationMs('8 seconds')).toBeNull();
  });
});
