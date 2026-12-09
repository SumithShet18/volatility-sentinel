import { utcDay } from '../usage.js';
import type { NewsArticle, NewsMode } from './types.js';

/**
 * Asset names and tickers used by the relevance filter. A result must mention
 * one of these in its title or snippet; this prevents a generic market story
 * from being attached to a symbol-specific alert.
 */
const ASSET_ALIASES: Record<string, readonly string[]> = {
  BTCUSDT: ['BTCUSDT', 'BTC', 'bitcoin'],
  ETHUSDT: ['ETHUSDT', 'ETH', 'ethereum', 'ether'],
  SOLUSDT: ['SOLUSDT', 'SOL', 'solana'],
};

const TRACKING_PARAMS = new Set(['gclid', 'fbclid', 'mc_cid', 'mc_eid', 'igshid']);

const HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

function decodeEntities(value: string): string {
  return value.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return HTML_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

/**
 * Removes markup and control characters, decodes common entities and caps the
 * length. News text is always untrusted; this runs before it is quoted into a
 * prompt or stored in a report. The length cap comes from configuration.
 */
export function sanitiseExternalText(value: string, maxLength: number): string {
  const withoutBlocks = value.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const withoutTags = withoutBlocks.replace(/<\/?[a-z][^>]*>/gi, ' ');
  const decoded = decodeEntities(withoutTags);
  const cleaned = decoded
    // eslint-disable-next-line no-control-regex -- stripping control characters is the point
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}…` : cleaned;
}

/** A canonical URL ignores tracking parameters, fragments, `www.` and case. */
export function canonicalUrl(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;

  url.hash = '';
  url.hostname = url.hostname.toLowerCase().replace(/^www\./, '');
  url.protocol = url.protocol.toLowerCase();

  const keys = [...url.searchParams.keys()];
  for (const key of keys) {
    if (key.toLowerCase().startsWith('utm_') || TRACKING_PARAMS.has(key.toLowerCase())) {
      url.searchParams.delete(key);
    }
  }
  url.searchParams.sort();
  url.pathname = url.pathname.replace(/\/$/, '') || '/';

  return url.toString();
}

/** True when the article names the asset (ticker or full name) in its text. */
export function isRelevant(
  article: Pick<NewsArticle, 'title' | 'snippet'>,
  asset: string,
): boolean {
  const aliases = ASSET_ALIASES[asset] ?? [asset];
  const haystack = `${article.title} ${article.snippet}`;
  return aliases.some((alias) => {
    const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}\\b`, 'i').test(haystack);
  });
}

function titleTokens(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((token) => token.length > 0),
  );
}

function jaccard(left: Set<string>, right: Set<string>): number {
  if (left.size === 0 && right.size === 0) return 1;
  let intersection = 0;
  for (const token of left) if (right.has(token)) intersection += 1;
  return intersection / (left.size + right.size - intersection);
}

/** The read-time limits applied to provider articles; all come from config. */
export interface NewsFilterLimits {
  /** Maximum characters kept from a snippet. */
  maxTextChars: number;
  /** Maximum characters kept from a title. */
  maxTitleChars: number;
  /** Title similarity at which one article counts as a duplicate. */
  titleSimilarity: number;
}

export interface FilterOptions extends NewsFilterLimits {
  asset: string;
  asOf: string;
  windowStart: string;
  mode: NewsMode;
}

export interface FilteredNewsArticle extends Omit<NewsArticle, 'publishedAt'> {
  publishedAt: string;
  title: string;
  snippet: string;
}

export interface FilterResult {
  articles: FilteredNewsArticle[];
  dropped: number;
}

/**
 * Applies the rules from section 7.8 in one place:
 *
 * - sanitise text;
 * - keep only http(s) URLs with a parseable publish time;
 * - drop anything after the alert or before the window start;
 * - in replay mode drop day-resolution articles published on the alert day;
 * - require the asset name or ticker;
 * - remove duplicate URLs and near-identical titles.
 */
export function filterNewsArticles(
  articles: readonly NewsArticle[],
  options: FilterOptions,
): FilterResult {
  const asOfMs = Date.parse(options.asOf);
  const windowStartMs = Date.parse(options.windowStart);
  const seenUrls = new Set<string>();
  const seenTitles: Set<string>[] = [];
  const kept: FilteredNewsArticle[] = [];
  let dropped = 0;

  for (const article of articles) {
    const title = sanitiseExternalText(article.title, options.maxTitleChars);
    const snippet = sanitiseExternalText(article.snippet, options.maxTextChars);
    const canonical = canonicalUrl(article.url);
    const publishedMs = article.publishedAt === null ? Number.NaN : Date.parse(article.publishedAt);

    if (
      title.length === 0 ||
      snippet.length === 0 ||
      canonical === null ||
      Number.isNaN(publishedMs) ||
      publishedMs > asOfMs ||
      publishedMs < windowStartMs
    ) {
      dropped += 1;
      continue;
    }

    // Day-resolution dates are unsafe in replay: the provider may have stamped
    // an article with a day that only became visible after the alert.
    if (
      options.mode === 'replay' &&
      article.dateResolution === 'day' &&
      utcDay(new Date(publishedMs)) === utcDay(new Date(asOfMs))
    ) {
      dropped += 1;
      continue;
    }

    if (!isRelevant({ title, snippet }, options.asset)) {
      dropped += 1;
      continue;
    }

    if (seenUrls.has(canonical)) {
      dropped += 1;
      continue;
    }

    const tokens = titleTokens(title);
    if (seenTitles.some((seen) => jaccard(seen, tokens) >= options.titleSimilarity)) {
      dropped += 1;
      continue;
    }

    seenUrls.add(canonical);
    seenTitles.push(tokens);
    kept.push({
      title,
      url: canonical,
      domain: article.domain,
      publishedAt: new Date(publishedMs).toISOString(),
      dateResolution: article.dateResolution,
      snippet,
    });
  }

  return { articles: kept, dropped };
}
