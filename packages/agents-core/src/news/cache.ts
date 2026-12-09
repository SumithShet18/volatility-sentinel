import { z } from 'zod';
import type { Queryable } from '../usage.js';
import type { NewsArticle, NewsProviderName } from './types.js';

export interface NewsCacheKey {
  provider: NewsProviderName;
  /** Normalised query text; the provider and window are part of the key. */
  query: string;
  windowStart: string;
  windowEnd: string;
}

export interface NewsCacheEntry {
  articles: NewsArticle[];
  droppedUnverified: number;
  fetchedAt: string | null;
  /** Provider reason, e.g. why an empty cassette has no evidence. */
  reason?: string | null;
}

export interface NewsCache {
  get(key: NewsCacheKey, now?: Date): Promise<NewsCacheEntry | null>;
  put(
    key: NewsCacheKey,
    entry: NewsCacheEntry,
    ttlSeconds: number | null,
    now?: Date,
  ): Promise<void>;
}

const cachedArticleSchema = z
  .object({
    title: z.string(),
    url: z.string(),
    domain: z.string().nullable(),
    publishedAt: z.string().nullable(),
    dateResolution: z.enum(['day', 'time']),
    snippet: z.string(),
  })
  .strict();

const cachedPayloadSchema = z
  .object({
    articles: z.array(cachedArticleSchema),
    droppedUnverified: z.number().int().nonnegative(),
    reason: z.string().nullable().optional(),
  })
  .strict();

export function normaliseQuery(query: string): string {
  return query.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Postgres cache from section 7.8. The key is the provider, normalised query
 * and exact window. Live entries expire; cassette entries are stored with
 * `expires_at = NULL` and never expire.
 */
export class PostgresNewsCache implements NewsCache {
  constructor(private readonly db: Queryable) {}

  async get(key: NewsCacheKey, now = new Date()): Promise<NewsCacheEntry | null> {
    const result = await this.db.query<{ payload: unknown; fetched_at: Date | string }>(
      `SELECT payload, fetched_at
       FROM news_cache
       WHERE provider = $1
         AND query_key = $2
         AND window_start = $3::timestamptz
         AND window_end = $4::timestamptz
         AND (expires_at IS NULL OR expires_at > $5::timestamptz)`,
      [key.provider, normaliseQuery(key.query), key.windowStart, key.windowEnd, now.toISOString()],
    );
    const row = result.rows[0];
    if (row === undefined) return null;

    const payload = typeof row.payload === 'string' ? safeJson(row.payload) : row.payload;
    const parsed = cachedPayloadSchema.safeParse(payload);
    if (!parsed.success) return null;

    return {
      articles: parsed.data.articles,
      droppedUnverified: parsed.data.droppedUnverified,
      fetchedAt:
        row.fetched_at instanceof Date
          ? row.fetched_at.toISOString()
          : new Date(row.fetched_at).toISOString(),
      reason: parsed.data.reason ?? null,
    };
  }

  async put(
    key: NewsCacheKey,
    entry: NewsCacheEntry,
    ttlSeconds: number | null,
    now = new Date(),
  ): Promise<void> {
    const expiresAt =
      ttlSeconds === null ? null : new Date(now.getTime() + ttlSeconds * 1000).toISOString();
    await this.db.query(
      `INSERT INTO news_cache
         (provider, query_key, window_start, window_end, payload, fetched_at, expires_at)
       VALUES ($1, $2, $3::timestamptz, $4::timestamptz, $5::jsonb, $6::timestamptz, $7::timestamptz)
       ON CONFLICT (provider, query_key, window_start, window_end)
       DO UPDATE SET payload = EXCLUDED.payload,
                     fetched_at = EXCLUDED.fetched_at,
                     expires_at = EXCLUDED.expires_at`,
      [
        key.provider,
        normaliseQuery(key.query),
        key.windowStart,
        key.windowEnd,
        JSON.stringify({
          articles: entry.articles,
          droppedUnverified: entry.droppedUnverified,
          reason: entry.reason ?? null,
        }),
        entry.fetchedAt ?? now.toISOString(),
        expiresAt,
      ],
    );
  }
}

/** Deterministic cache used by unit tests and by a single-process demo. */
export class InMemoryNewsCache implements NewsCache {
  private readonly entries = new Map<string, { entry: NewsCacheEntry; expiresAt: number | null }>();

  async get(key: NewsCacheKey, now = new Date()): Promise<NewsCacheEntry | null> {
    const found = this.entries.get(cacheKey(key));
    if (found === undefined) return null;
    if (found.expiresAt !== null && found.expiresAt <= now.getTime()) {
      this.entries.delete(cacheKey(key));
      return null;
    }
    return found.entry;
  }

  async put(
    key: NewsCacheKey,
    entry: NewsCacheEntry,
    ttlSeconds: number | null,
    now = new Date(),
  ): Promise<void> {
    this.entries.set(cacheKey(key), {
      entry,
      expiresAt: ttlSeconds === null ? null : now.getTime() + ttlSeconds * 1000,
    });
  }
}

function cacheKey(key: NewsCacheKey): string {
  return [key.provider, normaliseQuery(key.query), key.windowStart, key.windowEnd].join('\u0000');
}

function safeJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
