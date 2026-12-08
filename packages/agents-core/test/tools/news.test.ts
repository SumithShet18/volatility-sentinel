import { describe, expect, it } from 'vitest';
import type { ToolSet } from 'ai';
import {
  agentToolNames,
  createAiTools,
  groundedNewsSearchTool,
  sanitiseExternalText,
  toolRegistry,
  toolNames,
  toolsForAgent,
  executeTool,
} from '../../src/tools/index.js';
import { scriptedDb, toolContext } from '../helpers/tool-context.js';

const tavilyEnv = { NEWS_PROVIDER: 'tavily', TAVILY_API_KEY: 'tvly-test' };

interface Captured {
  url: string;
  body: Record<string, unknown>;
}

function fetchReturning(payload: unknown, captured: Captured[] = [], status = 200): typeof fetch {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    captured.push({
      url: String(url),
      body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
    });
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

describe('grounded_news_search', () => {
  it('reports news unavailable when no provider is configured', async () => {
    const result = await groundedNewsSearchTool.run(
      {},
      toolContext(scriptedDb([]), { fetch: fetchReturning({ results: [] }) }),
    );

    expect(result).toMatchObject({
      available: false,
      provider: 'none',
      results: [],
      sources: [],
      reason: 'no grounded news provider is configured',
    });
    expect(result.asOf).toBe('2022-11-09T12:00:00.000Z');
  });

  it('anchors the provider window to the alert timestamp', async () => {
    const captured: Captured[] = [];
    const ctx = toolContext(
      scriptedDb([]),
      { fetch: fetchReturning({ results: [] }, captured) },
      tavilyEnv,
    );

    const result = await groundedNewsSearchTool.run({ windowHours: 6 }, ctx);

    expect(captured).toHaveLength(1);
    expect(captured[0]?.body).toMatchObject({
      api_key: 'tvly-test',
      start_date: '2022-11-09',
      end_date: '2022-11-09',
      max_results: 5,
    });
    expect(result).toMatchObject({
      available: true,
      provider: 'tavily',
      windowHours: 6,
      asOf: '2022-11-09T12:00:00.000Z',
      requestedAsOf: null,
    });
    expect(result.query).toContain('BTCUSDT');
    expect(result.reason).toMatch(/no dated results/);
  });

  it('keeps only dated, in-window, http results and marks them untrusted', async () => {
    const payload = {
      results: [
        {
          title: 'Exchange halts withdrawals',
          url: 'https://news.example/a',
          content: 'A long story about the halt.',
          published_date: '2022-11-09T09:00:00.000Z',
        },
        {
          title: 'Undated rumour',
          url: 'https://news.example/b',
          content: 'No date, so unusable.',
        },
        {
          title: 'Future story',
          url: 'https://news.example/c',
          content: 'Published after the alert.',
          published_date: '2022-11-10T00:00:00.000Z',
        },
        {
          title: 'Stale story',
          url: 'https://news.example/d',
          content: 'Older than the window.',
          published_date: '2022-11-01T00:00:00.000Z',
        },
        {
          title: 'Bad url',
          url: 'javascript:alert(1)',
          content: 'Not a fetchable source.',
          published_date: '2022-11-09T10:00:00.000Z',
        },
        {
          title: '',
          url: 'https://news.example/e',
          content: 'Missing title.',
          published_date: '2022-11-09T10:00:00.000Z',
        },
      ],
    };
    const ctx = toolContext(scriptedDb([]), { fetch: fetchReturning(payload) }, tavilyEnv);

    const result = await groundedNewsSearchTool.run({}, ctx);

    expect(result.available).toBe(true);
    expect(result.results).toHaveLength(1);
    expect(result.results[0]).toMatchObject({
      title: 'Exchange halts withdrawals',
      url: 'https://news.example/a',
      publishedAt: '2022-11-09T09:00:00.000Z',
      untrusted: true,
    });
    expect(result.sources).toEqual([
      {
        title: 'Exchange halts withdrawals',
        url: 'https://news.example/a',
        publishedAt: '2022-11-09T09:00:00.000Z',
      },
    ]);
    expect(result.droppedUnverified).toBe(5);
    expect(result.reason).toBeNull();
  });

  it('fails the call when the provider returns an HTTP error', async () => {
    const ctx = toolContext(scriptedDb([]), { fetch: fetchReturning({}, [], 503) }, tavilyEnv);
    await expect(groundedNewsSearchTool.run({}, ctx)).rejects.toThrow(/HTTP 503/);
  });

  it('fails the call when the provider returns invalid JSON', async () => {
    const fetchStub = (async () => new Response('not json', { status: 200 })) as typeof fetch;
    const ctx = toolContext(scriptedDb([]), { fetch: fetchStub }, tavilyEnv);
    await expect(groundedNewsSearchTool.run({}, ctx)).rejects.toThrow(/invalid JSON/);
  });

  it('fails the call when the network request throws', async () => {
    const fetchStub = (async () => {
      throw new Error('socket closed');
    }) as typeof fetch;
    const ctx = toolContext(scriptedDb([]), { fetch: fetchStub }, tavilyEnv);
    await expect(groundedNewsSearchTool.run({}, ctx)).rejects.toThrow(/socket closed/);
  });

  it('records the failure through the executor instead of throwing', async () => {
    const ctx = toolContext(scriptedDb([]), { fetch: fetchReturning({}, [], 500) }, tavilyEnv);
    const execution = await executeTool(groundedNewsSearchTool, {}, ctx);
    expect(execution.ok).toBe(false);
    expect(execution.error).toMatch(/HTTP 500/);
    expect(execution.outputHash).toBe('');
  });
});

describe('sanitiseExternalText', () => {
  it('strips control characters and collapses whitespace', () => {
    expect(sanitiseExternalText('  Break\u0000ing\n\tnews  ')).toBe('Break ing news');
  });

  it('truncates long text with an ellipsis', () => {
    const result = sanitiseExternalText('x'.repeat(50), 10);
    expect(result).toHaveLength(10);
    expect(result.endsWith('…')).toBe(true);
  });
});

describe('tool registry', () => {
  it('registers every declared tool exactly once', () => {
    expect(Object.keys(toolRegistry).sort()).toEqual([...toolNames].sort());
    expect(toolNames).toHaveLength(13);
  });

  it('gives each agent only the tools section 7.2 assigns it', () => {
    expect(agentToolNames.supervisor).toEqual([
      'get_alert_context',
      'get_detector_snapshot',
      'recall_past_investigations',
    ]);
    expect(agentToolNames.market_analyst).toEqual([
      'get_returns_multi_horizon',
      'get_volume_surge',
      'get_cross_asset_correlation',
    ]);
    expect(agentToolNames.news_intelligence).toEqual(['grounded_news_search']);
    expect(agentToolNames.reporter).toEqual([]);
    expect(agentToolNames.verifier).toEqual([]);
    expect(toolsForAgent('risk_assessor').map((tool) => tool.name)).toEqual([
      'risk_score',
      'get_threshold_config',
    ]);
  });

  it('exposes AI SDK tools that return validated output', async () => {
    const set = createAiTools([toolRegistry.risk_score], toolContext(scriptedDb([])));
    const output = await invokeAiTool(set.risk_score, { z: 0, volumeRatio: 1, peerCount: 0 });
    expect(output).toMatchObject({ score: 0, level: 'Low' });
  });

  it('reports tool executions to the caller and throws on failure', async () => {
    const seen: string[] = [];
    const set = createAiTools(
      [toolRegistry.get_alert_context],
      toolContext(scriptedDb([{ rows: [] }])),
      {
        onExecution: (execution) => seen.push(execution.error ?? 'ok'),
      },
    );
    await expect(invokeAiTool(set.get_alert_context, {})).rejects.toThrow(/not stored/);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(/not stored/);
  });
});

/**
 * The AI SDK types the `execute` input as `never` when a tool is stored in a
 * generic `ToolSet`, so tests call it through a narrow local signature.
 */
function invokeAiTool(tool: ToolSet[string] | undefined, input: unknown): Promise<unknown> {
  const execute = tool?.execute as
    ((input: unknown, options: Record<string, unknown>) => Promise<unknown>) | undefined;
  if (!execute) throw new Error('tool has no execute function');
  return execute(input, { toolCallId: 'test-call', messages: [], context: {} });
}
