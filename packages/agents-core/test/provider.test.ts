import { fileURLToPath } from 'node:url';
import type { LanguageModel } from 'ai';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { loadConfig } from '@volsentry/config';
import {
  AgentRunner,
  AllProvidersFailedError,
  BudgetExceededError,
  InvestigationBudget,
  createProviderAdapters,
  type AgentsConfig,
  type InvokeFn,
  type ProviderAdapter,
  type ProviderName,
} from '../src/index.js';
import { MemoryUsageStore } from './helpers/memory-usage-store.js';

const configPath = fileURLToPath(new URL('../../../config/default.yaml', import.meta.url));

function agents(overrides: Partial<AgentsConfig> = {}): AgentsConfig {
  return { ...loadConfig({ path: configPath, env: {} }).agents, ...overrides };
}

function adapter(name: ProviderName): ProviderAdapter {
  return {
    name,
    model: (modelId) => ({ modelId, provider: name }) as unknown as LanguageModel,
  };
}

function success(usage = { inputTokens: 1000, outputTokens: 500 }) {
  return {
    text: '{"answer":42}',
    output: { answer: 42 },
    usage,
    toolCalls: [{ toolName: 'get_vol_stats', input: { symbol: 'BTCUSDT' } }],
    toolResults: [{ toolName: 'get_vol_stats', output: { z: 4 } }],
    steps: [
      {
        toolCalls: [
          {
            toolCallId: 'call-1',
            toolName: 'get_vol_stats',
            input: { symbol: 'BTCUSDT' },
            output: { z: 4 },
          },
        ],
        usage,
      },
    ],
  };
}

describe('provider fallback and budgets', () => {
  it('falls back once and records only the successful call', async () => {
    const store = new MemoryUsageStore();
    const models: string[] = [];
    const invoke: InvokeFn = async ({ adapter: current }) => {
      models.push(current.name);
      if (current.name === 'gemini') throw new Error('primary down');
      return success();
    };
    const runner = new AgentRunner({
      agents: agents(),
      providers: { gemini: adapter('gemini'), openrouter: adapter('openrouter') },
      usageStore: store,
      investigationId: 'inv-1',
      invoke,
    });

    const result = await runner.runText({
      node: 'anomaly_investigator',
      instructions: 'Investigate.',
      prompt: 'BTCUSDT moved.',
    });

    expect(models).toEqual(['gemini', 'openrouter']);
    expect(result.provider).toBe('openrouter');
    expect(result.model).toBe(agents().models.openrouter);
    expect(result.attempts).toBe(2);
    expect(result.toolCalls[0]?.toolName).toBe('get_vol_stats');
    expect(result.usage.costUsd).toBe(0.00155);
    expect(store.records).toHaveLength(1);
    expect(store.records[0]?.provider).toBe('openrouter');
    expect(store.total).toBeCloseTo(0.00155);
    expect(store.releases).toBe(1);
  });

  it('reports every failed attempt and releases both reservations', async () => {
    const store = new MemoryUsageStore();
    const invoke: InvokeFn = async ({ adapter: current }) => {
      throw new Error(`${current.name} unavailable`);
    };
    const runner = new AgentRunner({
      agents: agents(),
      providers: { gemini: adapter('gemini'), openrouter: adapter('openrouter') },
      usageStore: store,
      investigationId: 'inv-1',
      invoke,
    });

    const error = await runner
      .runText({ node: 'reporter', instructions: 'Write.', prompt: 'Report.' })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(AllProvidersFailedError);
    expect((error as AllProvidersFailedError).failures).toHaveLength(2);
    expect(store.total).toBe(0);
    expect(store.releases).toBe(2);
  });

  it('refuses to call when the daily cap cannot cover the reservation', async () => {
    const store = new MemoryUsageStore();
    let called = false;
    const runner = new AgentRunner({
      agents: agents({
        budgets: { ...agents().budgets, dailyUsd: 0.001, maxCostPerCallUsd: 0.05 },
      }),
      providers: { gemini: adapter('gemini') },
      usageStore: store,
      investigationId: 'inv-1',
      invoke: async () => {
        called = true;
        return success();
      },
    });

    await expect(
      runner.runText({ node: 'risk_assessor', instructions: 'Assess.', prompt: 'Risk.' }),
    ).rejects.toMatchObject({ scope: 'cost' });
    expect(called).toBe(false);
  });

  it('does not retry the fallback after the call budget is exhausted', async () => {
    const store = new MemoryUsageStore();
    const runner = new AgentRunner({
      agents: agents(),
      providers: { gemini: adapter('gemini'), openrouter: adapter('openrouter') },
      usageStore: store,
      investigationId: 'inv-1',
      budget: new InvestigationBudget({
        maxLlmCalls: 1,
        maxTokens: 10_000,
        totalTimeoutMs: 60_000,
      }),
      invoke: async () => {
        throw new Error('primary down');
      },
    });

    await expect(
      runner.runText({ node: 'reporter', instructions: 'Write.', prompt: 'Report.' }),
    ).rejects.toBeInstanceOf(BudgetExceededError);
    expect(store.reserves).toBe(1);
  });

  it('aborts a slow node at the configured timeout and tries the fallback', async () => {
    const store = new MemoryUsageStore();
    const runner = new AgentRunner({
      agents: agents({
        budgets: { ...agents().budgets, nodeTimeoutMs: 10, totalTimeoutMs: 5000 },
      }),
      providers: { gemini: adapter('gemini'), openrouter: adapter('openrouter') },
      usageStore: store,
      investigationId: 'inv-1',
      invoke: ({ signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('node timeout')), { once: true });
        }),
    });

    const started = Date.now();
    await expect(
      runner.runText({ node: 'news_intelligence', instructions: 'Search.', prompt: 'News.' }),
    ).rejects.toBeInstanceOf(AllProvidersFailedError);
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('uses the configured judge model only on the primary provider', async () => {
    const seen: string[] = [];
    const runner = new AgentRunner({
      agents: agents(),
      providers: { gemini: adapter('gemini'), openrouter: adapter('openrouter') },
      usageStore: new MemoryUsageStore(),
      investigationId: 'inv-1',
      invoke: async ({ modelId }) => {
        seen.push(modelId);
        return success();
      },
    });

    await runner.runText({
      node: 'verifier',
      instructions: 'Verify.',
      prompt: 'Check.',
      role: 'judge',
    });
    expect(seen).toEqual([agents().models.judge]);
  });

  it('passes a structured output schema through to the invoker', async () => {
    let sawSchema = false;
    const schema = z.object({ answer: z.number() });
    const runner = new AgentRunner({
      agents: agents(),
      providers: { gemini: adapter('gemini') },
      usageStore: new MemoryUsageStore(),
      investigationId: 'inv-1',
      invoke: async ({ request }) => {
        sawSchema = request.schema === schema;
        return success();
      },
    });

    const result = await runner.run({
      node: 'anomaly_investigator',
      instructions: 'Investigate.',
      prompt: 'BTCUSDT.',
      schema,
    });
    expect(sawSchema).toBe(true);
    expect(result.output).toEqual({ answer: 42 });
  });

  it('fails clearly when no provider key is configured', async () => {
    const store = new MemoryUsageStore();
    const runner = new AgentRunner({
      agents: agents(),
      providers: {},
      usageStore: store,
      investigationId: 'inv-1',
    });

    const error = await runner
      .runText({ node: 'reporter', instructions: 'Write.', prompt: 'Report.' })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AllProvidersFailedError);
    expect((error as AllProvidersFailedError).failures.map((failure) => failure.provider)).toEqual([
      'gemini',
      'openrouter',
    ]);
    expect(store.reserves).toBe(0);
  });
});

describe('provider adapters', () => {
  it('builds adapters only for configured keys', () => {
    const config = loadConfig({
      path: configPath,
      env: { GEMINI_API_KEY: 'gemini-key', OPENROUTER_API_KEY: 'openrouter-key' },
    });
    const adapters = createProviderAdapters(config.agents);
    expect(adapters.gemini?.name).toBe('gemini');
    expect(adapters.openrouter?.name).toBe('openrouter');

    const model = adapters.gemini?.model('configured-model') as { modelId?: string } | undefined;
    expect(model?.modelId).toBe('configured-model');
  });

  it('returns no adapters without keys', () => {
    expect(createProviderAdapters(agents())).toEqual({});
  });
});
