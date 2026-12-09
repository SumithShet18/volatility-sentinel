import { isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AppConfig } from '@volsentry/config';
import type { Symbol } from '@volsentry/schemas';
import { NewsCassetteProvider } from './cassette.js';
import { TavilyProvider } from './tavily.js';
import type { NewsMode, NewsProvider } from './types.js';

export * from './types.js';
export { NewsCassetteProvider, newsCassetteSchema, type NewsCassette } from './cassette.js';
export { TavilyProvider, classifyPublishedDate, type PublishedDate } from './tavily.js';
export {
  PostgresNewsCache,
  InMemoryNewsCache,
  normaliseQuery,
  type NewsCache,
  type NewsCacheEntry,
  type NewsCacheKey,
} from './cache.js';
export {
  PostgresNewsCreditLedger,
  InMemoryNewsCreditLedger,
  type NewsCreditLedger,
} from './credits.js';
export {
  canonicalUrl,
  filterNewsArticles,
  isRelevant,
  type FilterOptions,
  type FilterResult,
  type FilteredNewsArticle,
  type NewsFilterLimits,
} from './filter.js';
export { SingleFlight, type SingleFlightOutcome } from './single-flight.js';

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** Relative cassette paths are resolved from the repository root, not the cwd. */
export function resolveCassetteDir(directory: string): string {
  return isAbsolute(directory) ? directory : resolve(REPO_ROOT, directory);
}

export interface NewsProviderSelection {
  settings: AppConfig['agents']['news'];
  mode: NewsMode;
  apiKey?: string;
  fetch?: typeof fetch;
  now?: () => Date;
}

/**
 * The provider is chosen by mode, not by the model:
 *
 * - `none` means no grounded search is configured;
 * - a cassette provider is used for every replay run and when explicitly
 *   configured, so evaluation is deterministic and free;
 * - Tavily is used for live alerts.
 *
 * There is deliberately no GDELT runtime provider.
 */
export function selectNewsProvider(options: NewsProviderSelection): NewsProvider | null {
  const { settings, mode } = options;
  if (settings.provider === 'none') return null;

  if (settings.provider === 'cassette' || mode === 'replay') {
    return new NewsCassetteProvider({ directory: resolveCassetteDir(settings.cassetteDir) });
  }

  if (settings.provider === 'tavily' && options.apiKey) {
    return new TavilyProvider({
      endpoint: settings.endpoint,
      apiKey: options.apiKey,
      maxResults: settings.maxResults,
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      ...(options.now === undefined ? {} : { now: options.now }),
    });
  }

  return null;
}

/** Builds the provider-neutral query used by the tool and the cassette script. */
export function buildNewsQuery(asset: Symbol, asOf: string): string {
  return `${asset} crypto market news on ${asOf.slice(0, 10)}`;
}
