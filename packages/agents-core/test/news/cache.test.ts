import { describe, expect, it } from 'vitest';
import {
  InMemoryNewsCache,
  InMemoryNewsCreditLedger,
  PostgresNewsCache,
  PostgresNewsCreditLedger,
  normaliseQuery,
  type NewsCacheKey,
} from '../../src/news/index.js';
import { scriptedDb } from '../helpers/tool-context.js';

const key: NewsCacheKey = {
  provider: 'tavily',
  query: 'BTCUSDT crypto market news on 2022-11-09',
  windowStart: '2022-11-08T12:00:00.000Z',
  windowEnd: '2022-11-09T12:00:00.000Z',
};

const entry = {
  articles: [
    {
      title: 'Exchange halts withdrawals',
      url: 'https://news.example/a',
      domain: 'news.example',
      publishedAt: '2022-11-09T09:00:00.000Z',
      dateResolution: 'time' as const,
      snippet: 'BTC traders react.',
    },
  ],
  droppedUnverified: 2,
  fetchedAt: '2022-11-09T12:01:00.000Z',
  reason: null,
};

describe('normaliseQuery', () => {
  it('lowercases and collapses whitespace', () => {
    expect(normaliseQuery('  BTCUSDT   News ')).toBe('btcusdt news');
  });
});

describe('PostgresNewsCache', () => {
  it('reads a live entry from the cache', async () => {
    const db = scriptedDb([
      {
        rows: [
          {
            payload: { articles: entry.articles, droppedUnverified: 2 },
            fetched_at: new Date('2022-11-09T12:01:00.000Z'),
          },
        ],
      },
    ]);
    const cache = new PostgresNewsCache(db);

    const result = await cache.get(key, new Date('2022-11-09T12:05:00.000Z'));

    expect(result).toEqual(entry);
    expect(db.calls[0]?.values).toEqual([
      'tavily',
      'btcusdt crypto market news on 2022-11-09',
      key.windowStart,
      key.windowEnd,
      '2022-11-09T12:05:00.000Z',
    ]);
    expect(db.calls[0]?.text).toContain('expires_at IS NULL OR expires_at >');
  });

  it('keeps the provider reason for an empty result', async () => {
    const db = scriptedDb([
      {
        rows: [
          {
            payload: {
              articles: [],
              droppedUnverified: 0,
              reason: 'cassette contains no results',
            },
            fetched_at: new Date('2022-11-09T12:01:00.000Z'),
          },
        ],
      },
    ]);

    const result = await new PostgresNewsCache(db).get(key);

    expect(result).toMatchObject({ articles: [], reason: 'cassette contains no results' });
  });

  it('returns null on a miss and on an invalid payload', async () => {
    const miss = new PostgresNewsCache(scriptedDb([{ rows: [] }]));
    expect(await miss.get(key)).toBeNull();

    const invalid = new PostgresNewsCache(
      scriptedDb([{ rows: [{ payload: { nope: true }, fetched_at: new Date() }] }]),
    );
    expect(await invalid.get(key)).toBeNull();
  });

  it('writes an entry with a TTL and no expiry for cassettes', async () => {
    const db = scriptedDb([{ rows: [] }, { rows: [] }]);
    const cache = new PostgresNewsCache(db);
    const now = new Date('2022-11-09T12:00:00.000Z');

    await cache.put(key, entry, 60, now);
    expect(db.calls[0]?.values).toEqual([
      'tavily',
      'btcusdt crypto market news on 2022-11-09',
      key.windowStart,
      key.windowEnd,
      JSON.stringify({ articles: entry.articles, droppedUnverified: 2, reason: null }),
      '2022-11-09T12:01:00.000Z',
      '2022-11-09T12:01:00.000Z',
    ]);

    await cache.put({ ...key, provider: 'cassette' }, entry, null, now);
    expect(db.calls[1]?.values?.[6]).toBeNull();
  });
});

describe('InMemoryNewsCache', () => {
  it('hits, expires and keeps cassette entries forever', async () => {
    const cache = new InMemoryNewsCache();
    const now = new Date('2022-11-09T12:00:00.000Z');

    expect(await cache.get(key, now)).toBeNull();
    await cache.put(key, entry, 60, now);
    expect(await cache.get(key, new Date('2022-11-09T12:00:30.000Z'))).toEqual(entry);
    expect(await cache.get(key, new Date('2022-11-09T12:01:01.000Z'))).toBeNull();

    await cache.put({ ...key, provider: 'cassette' }, entry, null, now);
    expect(
      await cache.get({ ...key, provider: 'cassette' }, new Date('2030-01-01T00:00:00.000Z')),
    ).toEqual(entry);
  });
});

describe('PostgresNewsCreditLedger', () => {
  it('reserves only while the daily cap allows it', async () => {
    const allowed = new PostgresNewsCreditLedger(scriptedDb([{ rows: [{ credits: 1 }] }]));
    expect(await allowed.reserve(1, 2, new Date('2022-11-09T12:00:00.000Z'))).toBe(true);

    const denied = new PostgresNewsCreditLedger(scriptedDb([{ rows: [] }]));
    expect(await denied.reserve(1, 2, new Date('2022-11-09T12:00:00.000Z'))).toBe(false);
  });

  it('releases a reservation after a provider failure', async () => {
    const db = scriptedDb([{ rows: [] }]);
    const ledger = new PostgresNewsCreditLedger(db);
    await ledger.release(1, new Date('2022-11-09T12:00:00.000Z'));
    expect(db.calls[0]?.text).toContain('GREATEST(0, credits - $2::integer)');
    expect(db.calls[0]?.values).toEqual(['2022-11-09', 1]);
  });
});

describe('InMemoryNewsCreditLedger', () => {
  it('caps usage per UTC day and releases reservations', async () => {
    const ledger = new InMemoryNewsCreditLedger();
    const now = new Date('2022-11-09T12:00:00.000Z');

    expect(await ledger.reserve(1, 2, now)).toBe(true);
    expect(await ledger.reserve(1, 2, now)).toBe(true);
    expect(await ledger.reserve(1, 2, now)).toBe(false);
    expect(ledger.creditsUsed(now)).toBe(2);

    await ledger.release(1, now);
    expect(ledger.creditsUsed(now)).toBe(1);
    expect(await ledger.reserve(1, 2, now)).toBe(true);

    expect(await ledger.reserve(1, 2, new Date('2022-11-10T00:00:00.000Z'))).toBe(true);
  });
});
