import { describe, expect, it } from 'vitest';
import { query, ApiError } from '../src/lib/api';
import { POLL_INTERVALS } from '../src/lib/polling';
import { GLOSSARY } from '../src/lib/glossary';

describe('query builder', () => {
  it('skips empty values', () => {
    expect(query({ a: 1, b: undefined, c: '', d: 'x' })).toBe('?a=1&d=x');
  });

  it('returns an empty string when there is nothing to send', () => {
    expect(query({})).toBe('');
  });
});

describe('api errors', () => {
  it('keeps the HTTP status', () => {
    const error = new ApiError('not found', 404);
    expect(error.status).toBe(404);
    expect(error.name).toBe('ApiError');
  });
});

describe('polling intervals', () => {
  it('are positive numbers', () => {
    for (const value of Object.values(POLL_INTERVALS)) {
      expect(value).toBeGreaterThan(0);
    }
  });
});

describe('glossary', () => {
  it('explains every term in plain English and in technical words', () => {
    expect(GLOSSARY.length).toBeGreaterThan(10);
    for (const entry of GLOSSARY) {
      expect(entry.term.length).toBeGreaterThan(0);
      expect(entry.plain.length).toBeGreaterThan(10);
      expect(entry.technical.length).toBeGreaterThan(10);
    }
  });

  it('has no duplicate terms', () => {
    const terms = GLOSSARY.map((entry) => entry.term);
    expect(new Set(terms).size).toBe(terms.length);
  });
});
