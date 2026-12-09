import type { Symbol } from '@volsentry/schemas';

/** How the alert that triggered the investigation reached us. */
export type NewsMode = 'live' | 'replay';

export type NewsProviderId = 'tavily' | 'cassette' | 'none';
export type NewsProviderName = Exclude<NewsProviderId, 'none'>;

/**
 * A provider-neutral query. `asOf` is always the alert timestamp; providers
 * must never widen the window on their own.
 */
export interface NewsQuery {
  asset: Symbol;
  query: string;
  asOf: string;
  windowStart: string;
  windowHours: number;
  mode: NewsMode;
  maxResults: number;
}

/**
 * A raw provider article. Sanitisation, relevance filtering and the replay
 * same-day rule are applied by `filterNewsArticles`, not by the provider, so
 * every provider is judged by the same rules.
 */
export interface NewsArticle {
  title: string;
  url: string;
  domain: string | null;
  publishedAt: string | null;
  /** `day` means the provider only knows the publication day. */
  dateResolution: 'day' | 'time';
  snippet: string;
}

export interface NewsProviderResult {
  provider: NewsProviderName;
  /** False means the provider could not answer; an empty answer is still available. */
  available: boolean;
  articles: NewsArticle[];
  /** Articles the provider itself rejected because they were undated or malformed. */
  droppedUnverified: number;
  reason: string | null;
  /** Paid credits actually consumed (0 for cassettes and cache hits). */
  credits: number;
  fetchedAt: string | null;
}

export interface NewsProvider {
  readonly id: NewsProviderName;
  search(query: NewsQuery, signal?: AbortSignal): Promise<NewsProviderResult>;
}

export class NewsProviderError extends Error {
  constructor(
    public readonly provider: NewsProviderName,
    message: string,
  ) {
    super(`${provider} news provider failed: ${message}`);
    this.name = 'NewsProviderError';
  }
}
