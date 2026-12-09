import { basename } from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '@volsentry/config';
import { z } from 'zod';
import { isoTimestampSchema, symbolSchema } from '@volsentry/schemas';
import {
  NewsCassetteProvider,
  NewsProviderError,
  TavilyProvider,
  canonicalUrl,
  classifyPublishedDate,
  isRelevant,
  newsCassetteSchema,
  selectNewsProvider,
  type NewsQuery,
} from '../../src/news/index.js';
import { configPath } from '../helpers/tool-context.js';

const alertAt = '2022-11-09T12:00:00.000Z';
const windowStart = '2022-11-08T12:00:00.000Z';

const query: NewsQuery = {
  asset: 'BTCUSDT',
  query: 'BTCUSDT crypto market news on 2022-11-09',
  asOf: alertAt,
  windowStart,
  windowHours: 24,
  mode: 'live',
  maxResults: 5,
};

function settings() {
  return loadConfig({ path: configPath, env: {} }).agents.news;
}

function fetchReturning(payload: unknown, captured: Record<string, unknown>[] = [], status = 200) {
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    captured.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

describe('TavilyProvider', () => {
  it('sends the grounded news flags and maps dated results', async () => {
    const captured: Record<string, unknown>[] = [];
    const provider = new TavilyProvider({
      endpoint: 'https://api.tavily.example/search',
      apiKey: 'tvly-test',
      maxResults: 5,
      fetch: fetchReturning(
        {
          results: [
            {
              title: 'Exchange halts withdrawals',
              url: 'https://www.news.example/a',
              content: 'Bitcoin users react.',
              published_date: '2022-11-09T09:00:00.000Z',
            },
            {
              title: 'A dated story',
              url: 'https://news.example/b',
              content: 'BTC volume rose.',
              published_date: '2022-11-08',
            },
            {
              title: 'Undated rumour',
              url: 'https://news.example/c',
              content: 'No date.',
            },
          ],
        },
        captured,
      ),
      now: () => new Date('2026-12-08T00:00:00.000Z'),
    });

    const result = await provider.search(query);

    expect(captured[0]).toMatchObject({
      api_key: 'tvly-test',
      topic: 'news',
      search_depth: 'basic',
      max_results: 5,
      filter_by_published_date: true,
      include_published_date: true,
      start_date: '2022-11-08',
      end_date: '2022-11-09',
    });
    expect(result).toMatchObject({
      provider: 'tavily',
      available: true,
      credits: 1,
      droppedUnverified: 1,
      fetchedAt: '2026-12-08T00:00:00.000Z',
    });
    expect(result.articles[0]).toMatchObject({
      domain: 'news.example',
      publishedAt: '2022-11-09T09:00:00.000Z',
      dateResolution: 'time',
    });
    expect(result.articles[1]).toMatchObject({
      publishedAt: '2022-11-08T00:00:00.000Z',
      dateResolution: 'day',
    });
  });

  it('throws a typed error on an HTTP failure', async () => {
    const provider = new TavilyProvider({
      endpoint: 'https://api.tavily.example/search',
      apiKey: 'tvly-test',
      maxResults: 5,
      fetch: fetchReturning({}, [], 503),
    });
    await expect(provider.search(query)).rejects.toBeInstanceOf(NewsProviderError);
    await expect(provider.search(query)).rejects.toThrow(/HTTP 503/);
  });

  it('throws a typed error on invalid JSON', async () => {
    const fetchStub = (async () => new Response('not json', { status: 200 })) as typeof fetch;
    const provider = new TavilyProvider({
      endpoint: 'https://api.tavily.example/search',
      apiKey: 'tvly-test',
      maxResults: 5,
      fetch: fetchStub,
    });
    await expect(provider.search(query)).rejects.toThrow(/invalid JSON/);
  });

  it('throws a typed error when the network request rejects', async () => {
    const fetchStub = (async () => {
      throw new Error('socket closed');
    }) as typeof fetch;
    const provider = new TavilyProvider({
      endpoint: 'https://api.tavily.example/search',
      apiKey: 'tvly-test',
      maxResults: 5,
      fetch: fetchStub,
    });
    await expect(provider.search(query)).rejects.toThrow(/socket closed/);
  });
});

describe('classifyPublishedDate', () => {
  it('distinguishes day resolution from an explicit time', () => {
    expect(classifyPublishedDate('2022-11-09')).toEqual({
      iso: '2022-11-09T00:00:00.000Z',
      resolution: 'day',
    });
    expect(classifyPublishedDate('Wed, 09 Nov 2022 09:00:00 GMT')).toEqual({
      iso: '2022-11-09T09:00:00.000Z',
      resolution: 'time',
    });
    expect(classifyPublishedDate('2022-11-09T09:00:00Z')?.resolution).toBe('time');
  });

  it('rejects missing and malformed dates', () => {
    expect(classifyPublishedDate(undefined)).toBeNull();
    expect(classifyPublishedDate('')).toBeNull();
    expect(classifyPublishedDate('not a date')).toBeNull();
  });
});

describe('NewsCassetteProvider', () => {
  const cassette = {
    eventId: 'ftx-collapse-2022-11',
    asset: 'BTCUSDT',
    provider: 'tavily',
    fetchedAt: '2026-12-08T00:00:00.000Z',
    query: 'BTCUSDT crypto market news on 2022-11-09',
    window: { start: '2022-11-06T00:00:00.000Z', end: '2022-11-14T23:59:59.999Z' },
    searchWindow: { start: '2022-11-04T00:00:00.000Z', end: '2022-11-14T23:59:59.999Z' },
    count: 1,
    results: [
      {
        title: 'Exchange halts withdrawals',
        url: 'https://news.example/a',
        domain: 'news.example',
        publishedAt: '2022-11-09T09:00:00.000Z',
        dateResolution: 'time',
        snippet: 'BTC traders react.',
      },
    ],
    reason: null,
  };

  function providerWith(files: Record<string, unknown>) {
    return new NewsCassetteProvider({
      directory: 'cassettes',
      readdir: async () => [...Object.keys(files), 'events.json', 'ignore.txt'],
      readFile: async (path) => {
        const file = basename(path);
        if (!(file in files)) throw new Error(`missing ${file}`);
        return JSON.stringify(files[file]);
      },
    });
  }

  it('returns the cassette that covers the alert time', async () => {
    const result = await providerWith({ 'ftx.json': cassette }).search({
      ...query,
      mode: 'replay',
    });
    expect(result).toMatchObject({
      provider: 'cassette',
      available: true,
      credits: 0,
      fetchedAt: '2026-12-08T00:00:00.000Z',
    });
    expect(result.articles).toHaveLength(1);
  });

  it('reports unavailable when no cassette covers the alert', async () => {
    const other = { ...cassette, searchWindow: { start: '2023-01-01', end: '2023-01-02' } };
    const result = await providerWith({ 'other.json': other }).search({
      ...query,
      mode: 'replay',
    });
    expect(result).toMatchObject({
      available: false,
      reason: 'no cassette covers this alert',
      articles: [],
    });
  });

  it('keeps an empty cassette as an available no-evidence result', async () => {
    const empty = { ...cassette, count: 0, results: [], reason: null };
    const result = await providerWith({ 'empty.json': empty }).search({
      ...query,
      mode: 'replay',
    });
    expect(result).toMatchObject({
      available: true,
      articles: [],
      reason: 'cassette contains no results',
    });
  });

  it('ignores unreadable, malformed and unrelated cassette files', async () => {
    const result = await providerWith({
      'bad.json': 'not an object',
      'eth.json': { ...cassette, asset: 'ETHUSDT' },
    }).search({ ...query, mode: 'replay' });
    expect(result.available).toBe(false);
  });

  it('throws a typed error when the cassette directory cannot be read', async () => {
    const provider = new NewsCassetteProvider({
      directory: 'missing',
      readdir: async () => {
        throw new Error('ENOENT');
      },
    });
    await expect(provider.search({ ...query, mode: 'replay' })).rejects.toThrow(/ENOENT/);
  });
});

describe('selectNewsProvider', () => {
  const base = settings();

  it('returns null when no provider is configured', () => {
    expect(
      selectNewsProvider({ settings: { ...base, provider: 'none' }, mode: 'live' }),
    ).toBeNull();
  });

  it('uses the cassette provider for replay and explicit cassette mode', () => {
    expect(
      selectNewsProvider({
        settings: { ...base, provider: 'tavily' },
        mode: 'replay',
        apiKey: 'tvly-test',
      })?.id,
    ).toBe('cassette');
    expect(
      selectNewsProvider({ settings: { ...base, provider: 'cassette' }, mode: 'live' })?.id,
    ).toBe('cassette');
  });

  it('uses Tavily for live mode only when a key is present', () => {
    expect(
      selectNewsProvider({ settings: { ...base, provider: 'tavily' }, mode: 'live' })?.id,
    ).toBeUndefined();
    expect(
      selectNewsProvider({
        settings: { ...base, provider: 'tavily' },
        mode: 'live',
        apiKey: 'tvly-test',
      })?.id,
    ).toBe('tavily');
  });
});

describe('committed news cassettes', () => {
  const directory = fileURLToPath(new URL('../../../../eval/news-cassettes/', import.meta.url));
  const eventSchema = z
    .object({
      id: z.string().min(1),
      label: z.string().min(1),
      query: z.string().min(1),
      assets: z.array(symbolSchema).min(1),
      window: z.object({ start: isoTimestampSchema, end: isoTimestampSchema }).strict(),
    })
    .strict();
  const catalogue = z
    .object({ events: z.array(eventSchema).min(1) })
    .strict()
    .parse(JSON.parse(readFileSync(`${directory}events.json`, 'utf8')));

  it('validates every cassette and records its result count', () => {
    const files = readdirSync(directory).filter(
      (file) => file.endsWith('.json') && file !== 'events.json',
    );
    expect(files.length).toBeGreaterThan(0);

    for (const file of files) {
      const cassette = newsCassetteSchema.parse(
        JSON.parse(readFileSync(`${directory}${file}`, 'utf8')),
      );
      expect(cassette.count, file).toBe(cassette.results.length);
      for (const result of cassette.results) {
        expect(canonicalUrl(result.url), `${file} ${result.url}`).toBe(result.url);
        expect(isRelevant(result, cassette.asset), `${file} ${result.title}`).toBe(true);
        expect(result.publishedAt, `${file} ${result.title}`).not.toBeNull();
        const published = Date.parse(result.publishedAt!);
        expect(published).toBeGreaterThanOrEqual(Date.parse(cassette.searchWindow.start));
        expect(published).toBeLessThanOrEqual(Date.parse(cassette.searchWindow.end));
      }
    }
  });

  it('covers every labelled event and asset', () => {
    const files = new Set(
      readdirSync(directory).filter((file) => file.endsWith('.json') && file !== 'events.json'),
    );
    for (const event of catalogue.events) {
      for (const asset of event.assets) {
        expect(files.has(`${event.id}__${asset}.json`), `${event.id} ${asset}`).toBe(true);
      }
    }
  });
});
