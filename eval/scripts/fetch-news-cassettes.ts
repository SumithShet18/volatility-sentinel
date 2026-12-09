import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { loadConfig } from '@volsentry/config';
import { isoTimestampSchema, symbolSchema } from '@volsentry/schemas';
import {
  TavilyProvider,
  filterNewsArticles,
  resolveCassetteDir,
  type NewsArticle,
  type NewsProviderResult,
} from '@volsentry/agents-core';

const configPath = fileURLToPath(new URL('../../config/default.yaml', import.meta.url));
const defaultEventsPath = fileURLToPath(new URL('../news-cassettes/events.json', import.meta.url));
const envPath = fileURLToPath(new URL('../../.env', import.meta.url));

// `npm run news:cassettes` is a local operator script, so it may read the
// git-ignored .env file directly. Application processes still receive env from
// their runtime, and a real environment variable always wins.
if (existsSync(envPath)) process.loadEnvFile(envPath);

const ASSET_QUERY_NAMES: Record<string, string> = {
  BTCUSDT: 'Bitcoin',
  ETHUSDT: 'Ethereum',
  SOLUSDT: 'Solana',
};

const eventSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    /** Event-specific search terms; the asset name and ticker are appended. */
    query: z.string().min(1),
    assets: z.array(symbolSchema).min(1),
    window: z.object({ start: isoTimestampSchema, end: isoTimestampSchema }).strict(),
  })
  .strict();

const catalogueSchema = z
  .object({
    events: z.array(eventSchema).min(1),
  })
  .strict();

type CatalogueEvent = z.infer<typeof eventSchema>;

interface Cassette {
  eventId: string;
  asset: string;
  provider: 'tavily';
  fetchedAt: string | null;
  query: string;
  window: { start: string; end: string };
  searchWindow: { start: string; end: string };
  count: number;
  results: NewsArticle[];
  reason: string | null;
}

function argument(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length);
}

function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

function cassetteFor(
  event: CatalogueEvent,
  asset: string,
  query: string,
  searchWindow: { start: string; end: string },
  result: NewsProviderResult | null,
  articles: NewsArticle[],
  reason: string | null,
): Cassette {
  return {
    eventId: event.id,
    asset,
    provider: 'tavily',
    fetchedAt: result?.fetchedAt ?? null,
    query,
    window: event.window,
    searchWindow,
    count: articles.length,
    results: articles,
    reason,
  };
}

function assetQueryName(asset: string): string {
  return ASSET_QUERY_NAMES[asset] ?? asset;
}

async function main(): Promise<void> {
  const eventsPath = argument('events') ?? defaultEventsPath;
  const outDir = resolveCassetteDir(
    argument('out') ?? loadConfig({ path: configPath }).agents.news.cassetteDir,
  );
  const allowEmpty = flag('allow-empty');

  const catalogue = catalogueSchema.parse(JSON.parse(readFileSync(eventsPath, 'utf8')));
  const config = loadConfig({ path: configPath });
  const leadInDays = config.agents.news.cassette.leadInDays;
  const apiKey = config.agents.secrets.tavilyApiKey;
  if (apiKey === undefined && !allowEmpty) {
    throw new Error(
      'TAVILY_API_KEY is not set. Pass --allow-empty to write empty cassettes with a recorded reason.',
    );
  }

  mkdirSync(outDir, { recursive: true });

  let written = 0;
  let empty = 0;
  let failed = 0;
  let totalResults = 0;

  for (const event of catalogue.events) {
    const searchWindow = {
      start: new Date(Date.parse(event.window.start) - leadInDays * 86_400_000).toISOString(),
      end: event.window.end,
    };

    for (const asset of event.assets) {
      const query = `${event.query} ${assetQueryName(asset)} ${asset}`;
      let result: NewsProviderResult | null = null;
      let reason: string | null = null;

      if (apiKey === undefined) {
        reason = 'TAVILY_API_KEY is not set';
      } else {
        const provider = new TavilyProvider({
          endpoint: config.agents.news.endpoint,
          apiKey,
          maxResults: config.agents.news.maxResults,
        });
        try {
          result = await provider.search({
            asset,
            query,
            asOf: searchWindow.end,
            windowStart: searchWindow.start,
            windowHours: Math.ceil(
              (Date.parse(searchWindow.end) - Date.parse(searchWindow.start)) / 3_600_000,
            ),
            mode: 'replay',
            maxResults: config.agents.news.maxResults,
          });
        } catch (error) {
          failed += 1;
          reason = error instanceof Error ? error.message : String(error);
        }
      }

      // Store only articles that the tool would return, so cassette counts
      // describe evidence rather than raw provider noise. The time window is
      // the full search window; per-alert replay filters still run in the tool.
      const filtered =
        result === null
          ? null
          : filterNewsArticles(result.articles, {
              asset,
              asOf: searchWindow.end,
              windowStart: searchWindow.start,
              mode: 'live',
              ...config.agents.news.filter,
            });
      const articles = filtered?.articles ?? [];
      if (reason === null) {
        if (result === null) {
          reason = 'provider returned no result';
        } else if (result.articles.length === 0) {
          reason = 'provider returned no results';
        } else if (articles.length === 0) {
          reason = `provider returned ${result.articles.length} results but none passed the news filters`;
        }
      }

      const cassette = cassetteFor(event, asset, query, searchWindow, result, articles, reason);
      const fileName = `${event.id}__${asset}.json`;
      writeFileSync(join(outDir, fileName), `${JSON.stringify(cassette, null, 2)}\n`, 'utf8');

      const raw = result?.articles.length ?? 0;
      written += 1;
      totalResults += cassette.count;
      if (cassette.count === 0) empty += 1;
      const suffix = reason === null ? '' : ` (${reason})`;
      console.log(`${fileName}: ${cassette.count} kept from ${raw}${suffix}`);
    }
  }

  console.log(
    `\nWrote ${written} cassettes to ${outDir}: ${totalResults} results, ${empty} empty, ${failed} failed.`,
  );
  if (failed > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
