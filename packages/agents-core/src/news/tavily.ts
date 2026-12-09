import { z } from 'zod';
import {
  NewsProviderError,
  type NewsArticle,
  type NewsProvider,
  type NewsProviderResult,
  type NewsQuery,
} from './types.js';

const responseSchema = z.object({
  results: z
    .array(
      z.object({
        title: z.string().optional(),
        url: z.string().optional(),
        content: z.string().optional(),
        published_date: z.string().optional(),
      }),
    )
    .optional(),
});

export interface TavilyProviderOptions {
  endpoint: string;
  apiKey: string;
  maxResults: number;
  fetch?: typeof fetch;
  now?: () => Date;
}

/**
 * Tavily is the live primary. It is asked for `topic: news`, day-resolution
 * start and end dates and `filter_by_published_date` so undated results are
 * dropped by the provider as well as by our own filter.
 *
 * One `basic` search consumes one credit. The caller owns the daily cap and
 * reserves the credit before this method is invoked.
 */
export class TavilyProvider implements NewsProvider {
  readonly id = 'tavily' as const;

  private readonly fetchImpl: typeof fetch;
  private readonly now: () => Date;

  constructor(private readonly options: TavilyProviderOptions) {
    this.fetchImpl = options.fetch ?? fetch;
    this.now = options.now ?? (() => new Date());
  }

  async search(query: NewsQuery, signal?: AbortSignal): Promise<NewsProviderResult> {
    let response: Response;
    try {
      response = await this.fetchImpl(this.options.endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          api_key: this.options.apiKey,
          query: query.query,
          topic: 'news',
          search_depth: 'basic',
          max_results: this.options.maxResults,
          include_answer: false,
          include_published_date: true,
          filter_by_published_date: true,
          start_date: query.windowStart.slice(0, 10),
          end_date: query.asOf.slice(0, 10),
        }),
        signal,
      });
    } catch (error) {
      throw new NewsProviderError('tavily', error instanceof Error ? error.message : String(error));
    }

    if (!response.ok) {
      throw new NewsProviderError('tavily', `HTTP ${response.status}`);
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new NewsProviderError('tavily', 'invalid JSON');
    }

    const parsed = responseSchema.safeParse(body);
    if (!parsed.success) {
      throw new NewsProviderError('tavily', 'invalid JSON shape');
    }

    const articles: NewsArticle[] = [];
    let droppedUnverified = 0;
    for (const item of parsed.data.results ?? []) {
      const title = item.title ?? '';
      const url = item.url ?? '';
      const snippet = item.content ?? '';
      const published = classifyPublishedDate(item.published_date);
      if (title.length === 0 || url.length === 0 || snippet.length === 0 || published === null) {
        droppedUnverified += 1;
        continue;
      }
      articles.push({
        title,
        url,
        domain: hostname(url),
        publishedAt: published.iso,
        dateResolution: published.resolution,
        snippet,
      });
    }

    return {
      provider: 'tavily',
      available: true,
      articles,
      droppedUnverified,
      reason: null,
      credits: 1,
      fetchedAt: this.now().toISOString(),
    };
  }
}

export interface PublishedDate {
  iso: string;
  resolution: 'day' | 'time';
}

/**
 * Tavily returns either `YYYY-MM-DD` or a full date string. A date-only value
 * is day resolution and must not be treated as midnight for the replay
 * same-day check.
 */
export function classifyPublishedDate(value: string | undefined): PublishedDate | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const parsed = Date.parse(`${trimmed}T00:00:00.000Z`);
    if (Number.isNaN(parsed)) return null;
    return { iso: new Date(parsed).toISOString(), resolution: 'day' };
  }

  const parsed = Date.parse(trimmed);
  if (Number.isNaN(parsed)) return null;
  const hasTime = /\d{1,2}:\d{2}/.test(trimmed) || trimmed.includes('T');
  return { iso: new Date(parsed).toISOString(), resolution: hasTime ? 'time' : 'day' };
}

function hostname(value: string): string | null {
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}
