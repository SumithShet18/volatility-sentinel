import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { isoTimestampSchema, symbolSchema } from '@volsentry/schemas';
import {
  NewsProviderError,
  type NewsArticle,
  type NewsProvider,
  type NewsProviderResult,
  type NewsQuery,
} from './types.js';

const articleSchema = z
  .object({
    title: z.string(),
    url: z.string(),
    domain: z.string().nullable(),
    publishedAt: isoTimestampSchema.nullable(),
    dateResolution: z.enum(['day', 'time']),
    snippet: z.string(),
  })
  .strict();

export const newsCassetteSchema = z
  .object({
    eventId: z.string().min(1),
    asset: symbolSchema,
    provider: z.literal('tavily'),
    fetchedAt: isoTimestampSchema.nullable(),
    query: z.string().min(1),
    /** The labelled event window from the catalogue. */
    window: z.object({ start: isoTimestampSchema, end: isoTimestampSchema }).strict(),
    /** The window actually sent to the provider (includes the lead-in). */
    searchWindow: z.object({ start: isoTimestampSchema, end: isoTimestampSchema }).strict(),
    count: z.number().int().nonnegative(),
    results: z.array(articleSchema),
    reason: z.string().nullable().optional(),
  })
  .strict();

export type NewsCassette = z.infer<typeof newsCassetteSchema>;

export interface CassetteProviderOptions {
  directory: string;
  readdir?: (directory: string) => Promise<string[]>;
  readFile?: (path: string) => Promise<string>;
}

/**
 * Reads frozen Tavily snapshots from `eval/news-cassettes`. A cassette covers
 * one labelled event and one asset. The provider only returns the snapshot for
 * the event that contains the alert time; the tool still applies the alert
 * window, relevance and replay same-day rules.
 */
export class NewsCassetteProvider implements NewsProvider {
  readonly id = 'cassette' as const;

  private readonly listDirectory: (directory: string) => Promise<string[]>;
  private readonly readTextFile: (path: string) => Promise<string>;

  constructor(private readonly options: CassetteProviderOptions) {
    this.listDirectory = options.readdir ?? ((directory) => readdir(directory));
    this.readTextFile = options.readFile ?? ((path) => readFile(path, { encoding: 'utf8' }));
  }

  async search(query: NewsQuery): Promise<NewsProviderResult> {
    let files: string[];
    try {
      files = await this.listDirectory(this.options.directory);
    } catch (error) {
      throw new NewsProviderError(
        'cassette',
        `cannot read ${this.options.directory}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    const candidates: NewsCassette[] = [];
    for (const file of files.filter((name) => name.endsWith('.json') && name !== 'events.json')) {
      let raw: string;
      try {
        raw = await this.readTextFile(join(this.options.directory, file));
      } catch {
        continue;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      const cassette = newsCassetteSchema.safeParse(parsed);
      if (!cassette.success || cassette.data.asset !== query.asset) continue;
      if (!contains(cassette.data.searchWindow, query.asOf)) continue;
      candidates.push(cassette.data);
    }

    if (candidates.length === 0) {
      return {
        provider: 'cassette',
        available: false,
        articles: [],
        droppedUnverified: 0,
        reason: 'no cassette covers this alert',
        credits: 0,
        fetchedAt: null,
      };
    }

    // Deterministic when an event has more than one cassette: the latest
    // window start wins, then the file order already supplied by readdir.
    candidates.sort(
      (left, right) => Date.parse(right.searchWindow.start) - Date.parse(left.searchWindow.start),
    );
    const cassette = candidates[0]!;
    const articles: NewsArticle[] = cassette.results.map((result) => ({ ...result }));

    return {
      provider: 'cassette',
      available: true,
      articles,
      droppedUnverified: 0,
      reason: articles.length === 0 ? (cassette.reason ?? 'cassette contains no results') : null,
      credits: 0,
      fetchedAt: cassette.fetchedAt,
    };
  }
}

function contains(window: { start: string; end: string }, value: string): boolean {
  const time = Date.parse(value);
  return time >= Date.parse(window.start) && time <= Date.parse(window.end);
}
