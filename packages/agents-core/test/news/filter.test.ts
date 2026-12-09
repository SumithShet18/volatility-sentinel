import { describe, expect, it } from 'vitest';
import {
  canonicalUrl,
  filterNewsArticles,
  isRelevant,
  sanitiseExternalText,
} from '../../src/news/filter.js';
import type { NewsArticle } from '../../src/news/types.js';

const alertAt = '2022-11-09T12:00:00.000Z';
const windowStart = '2022-11-08T12:00:00.000Z';

/** The filter limits are configuration, so every test states them explicitly. */
const limits = {
  maxTextChars: 600,
  maxTitleChars: 200,
  titleSimilarity: 0.8,
} as const;

function article(overrides: Partial<NewsArticle> = {}): NewsArticle {
  return {
    title: 'Bitcoin exchange halts withdrawals',
    url: 'https://news.example.com/story',
    domain: 'news.example.com',
    publishedAt: '2022-11-09T09:00:00.000Z',
    dateResolution: 'time',
    snippet: 'BTC traders react to the halt.',
    ...overrides,
  };
}

describe('sanitiseExternalText', () => {
  it('strips script and style blocks, tags and control characters', () => {
    const nul = String.fromCharCode(0);
    const value = `<script>alert(1)</script><style>body{}</style><p>Break<b>ing</b>${nul} news</p>`;
    expect(sanitiseExternalText(value, limits.maxTextChars)).toBe('Break ing news');
  });

  it('decodes common entities', () => {
    const amp = '&';
    const encoded = `A ${amp}amp; B ${amp}lt;c${amp}gt; ${amp}#39;quoted${amp}#39;`;
    expect(sanitiseExternalText(encoded, limits.maxTextChars)).toBe("A & B <c> 'quoted'");
  });

  it('truncates long text with an ellipsis at the configured limit', () => {
    const result = sanitiseExternalText('x'.repeat(50), 10);
    expect(result).toHaveLength(10);
    expect(result.endsWith(String.fromCharCode(0x2026))).toBe(true);
  });
});

describe('canonicalUrl', () => {
  it('normalises host, fragment, trailing slash and tracking parameters', () => {
    expect(canonicalUrl('HTTPS://WWW.News.Example.com/a/?utm_source=x&b=2&a=1#section')).toBe(
      'https://news.example.com/a?a=1&b=2',
    );
  });

  it('rejects non-http URLs and malformed values', () => {
    expect(canonicalUrl('javascript:alert(1)')).toBeNull();
    expect(canonicalUrl('not a url')).toBeNull();
  });
});

describe('isRelevant', () => {
  it('accepts the ticker, the symbol and the asset name', () => {
    expect(isRelevant({ title: 'BTC rallies', snippet: '' }, 'BTCUSDT')).toBe(true);
    expect(isRelevant({ title: '', snippet: 'BTCUSDT volume' }, 'BTCUSDT')).toBe(true);
    expect(isRelevant({ title: 'Bitcoin miners', snippet: '' }, 'BTCUSDT')).toBe(true);
  });

  it('rejects unrelated text and avoids matching inside another word', () => {
    expect(isRelevant({ title: 'Ethereum upgrade', snippet: '' }, 'BTCUSDT')).toBe(false);
    expect(isRelevant({ title: 'A solution for exchanges', snippet: '' }, 'SOLUSDT')).toBe(false);
  });
});

describe('filterNewsArticles', () => {
  it('keeps in-window dated articles and drops undated, future and stale rows', () => {
    const result = filterNewsArticles(
      [
        article(),
        article({ url: 'https://news.example.com/undated', publishedAt: null }),
        article({
          url: 'https://news.example.com/future',
          publishedAt: '2022-11-09T13:00:00.000Z',
        }),
        article({ url: 'https://news.example.com/stale', publishedAt: '2022-11-01T00:00:00.000Z' }),
        article({ url: 'https://news.example.com/blank', title: '   ' }),
      ],
      { asset: 'BTCUSDT', asOf: alertAt, windowStart, mode: 'live', ...limits },
    );

    expect(result.articles).toHaveLength(1);
    expect(result.articles[0]?.url).toBe('https://news.example.com/story');
    expect(result.dropped).toBe(4);
  });

  it('drops day-resolution same-day rows in replay mode but keeps timed ones', () => {
    const result = filterNewsArticles(
      [
        article({ url: 'https://news.example.com/day', dateResolution: 'day' }),
        article({
          url: 'https://news.example.com/timed',
          dateResolution: 'time',
          publishedAt: '2022-11-09T11:00:00.000Z',
        }),
      ],
      { asset: 'BTCUSDT', asOf: alertAt, windowStart, mode: 'replay', ...limits },
    );

    expect(result.articles.map((entry) => entry.url)).toEqual(['https://news.example.com/timed']);
    expect(result.dropped).toBe(1);
  });

  it('allows day-resolution same-day rows in live mode', () => {
    const result = filterNewsArticles(
      [article({ dateResolution: 'day', publishedAt: '2022-11-09T00:00:00.000Z' })],
      { asset: 'BTCUSDT', asOf: alertAt, windowStart, mode: 'live', ...limits },
    );

    expect(result.articles).toHaveLength(1);
  });

  it('removes duplicate URLs and near-identical titles', () => {
    const result = filterNewsArticles(
      [
        article({ url: 'https://news.example.com/a?utm_source=one' }),
        article({ url: 'https://www.news.example.com/a/' }),
        article({
          url: 'https://other.example.com/b',
          title: 'Bitcoin exchange halts withdrawals',
        }),
        article({
          url: 'https://other.example.com/c',
          title: 'Bitcoin exchange halts all withdrawals',
        }),
      ],
      { asset: 'BTCUSDT', asOf: alertAt, windowStart, mode: 'live', ...limits },
    );

    expect(result.articles).toHaveLength(1);
    expect(result.dropped).toBe(3);
  });

  it('requires the asset to appear in the article', () => {
    const result = filterNewsArticles(
      [article({ title: 'Ethereum upgrade ships', snippet: 'ETH validators approve.' })],
      { asset: 'BTCUSDT', asOf: alertAt, windowStart, mode: 'live', ...limits },
    );

    expect(result.articles).toEqual([]);
    expect(result.dropped).toBe(1);
  });

  it('truncates titles and snippets to the configured limits', () => {
    const result = filterNewsArticles(
      [
        article({
          title: 'Bitcoin exchange halts withdrawals across every major venue today',
          snippet: `BTC traders react to the halt. ${'x'.repeat(200)}`,
        }),
      ],
      {
        asset: 'BTCUSDT',
        asOf: alertAt,
        windowStart,
        mode: 'live',
        maxTextChars: 40,
        maxTitleChars: 25,
        titleSimilarity: 0.8,
      },
    );

    expect(result.articles).toHaveLength(1);
    expect(result.articles[0]?.title).toHaveLength(25);
    expect(result.articles[0]?.snippet).toHaveLength(40);
  });

  it('keeps near-identical titles when the configured similarity is not reached', () => {
    const articles = [
      article({ url: 'https://other.example.com/b', title: 'Bitcoin exchange halts withdrawals' }),
      article({
        url: 'https://other.example.com/c',
        title: 'Bitcoin exchange halts all withdrawals',
      }),
    ];

    const strict = filterNewsArticles(articles, {
      asset: 'BTCUSDT',
      asOf: alertAt,
      windowStart,
      mode: 'live',
      maxTextChars: 600,
      maxTitleChars: 200,
      titleSimilarity: 0.8,
    });
    const lenient = filterNewsArticles(articles, {
      asset: 'BTCUSDT',
      asOf: alertAt,
      windowStart,
      mode: 'live',
      maxTextChars: 600,
      maxTitleChars: 200,
      titleSimilarity: 0.85,
    });

    expect(strict.articles).toHaveLength(1);
    expect(strict.dropped).toBe(1);
    expect(lenient.articles).toHaveLength(2);
    expect(lenient.dropped).toBe(0);
  });
});
