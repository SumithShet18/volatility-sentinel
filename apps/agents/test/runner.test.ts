import { describe, expect, it, vi } from 'vitest';
import {
  InMemoryNewsCache,
  type InvokeFn,
  type NewsCreditLedger,
  type NewsProvider,
  type Queryable,
} from '@volsentry/agents-core';
import { loadConfig } from '@volsentry/config';
import { investigationReportSchema, type InvestigationReport } from '@volsentry/schemas';
import { createAgentsMetrics } from '../src/metrics.js';
import { createInvestigationRunner } from '../src/runner.js';

const now = new Date('2026-12-09T00:00:00.000Z');

const alert = {
  alertId: 'BTCUSDT-open-1',
  alertType: 'open' as const,
  symbol: 'BTCUSDT' as const,
  tier: 'High' as const,
  ts: '2026-12-09T00:00:00.000Z',
  episodeStart: '2026-12-08T23:45:00.000Z',
  z: 6,
};

function database(): Queryable {
  return {
    async query<T>(text: string) {
      if (text.includes('INSERT INTO daily_llm_cost')) {
        return { rows: [{ cost_usd: '0.001' }] as T[] };
      }
      if (text.includes('volume_ratio')) {
        return { rows: [{ volume_ratio: '1.4', elevated_peers: '0' }] as T[] };
      }
      return { rows: [] as T[] };
    },
  };
}

function config() {
  const base = loadConfig();
  return {
    ...base,
    agents: { ...base.agents, secrets: {} },
    telegram: { ...base.telegram, enabled: false },
  };
}

const credits: NewsCreditLedger = {
  async reserve() {
    return true;
  },
  async release() {},
};

const provider: NewsProvider = {
  id: 'tavily',
  async search() {
    return {
      provider: 'tavily',
      available: true,
      articles: [],
      credits: 0,
      droppedUnverified: 0,
      reason: null,
      fetchedAt: null,
    };
  },
};

function providers() {
  const adapter = { name: 'gemini' as const, model: () => ({}) as never };
  return { gemini: adapter, openrouter: { ...adapter, name: 'openrouter' as const } };
}

function invoke(): InvokeFn {
  return vi.fn(async ({ request }) => {
    const output =
      request.node === 'supervisor'
        ? { rationale: 'The policy route already covers the evidence.', addSpecialists: [] }
        : request.node === 'risk_assessor'
          ? {
              summary: 'The deterministic score is consistent with the findings.',
              confidence: 0.7,
              adjustment: 0,
              justification: 'The deterministic score already reflects z, volume and peers.',
              evidence: [],
            }
          : request.node === 'reporter'
            ? {
                headline: 'BTCUSDT volatility review',
                executiveSummary: 'The evidence is consistent with the deterministic assessment.',
              }
            : {
                summary: 'The move is consistent with the detector evidence.',
                confidence: 0.7,
                signal: 'neutral',
                evidence: [],
              };
    return {
      text: JSON.stringify(output),
      output,
      usage: { inputTokens: 10, outputTokens: 5 },
      toolCalls: [],
      toolResults: [],
      steps: [],
    };
  });
}

describe('investigation runner', () => {
  it('runs the graph, persists, publishes and notifies once', async () => {
    const published: InvestigationReport[] = [];
    const notified: InvestigationReport[] = [];
    const saved: InvestigationReport[] = [];
    const runner = createInvestigationRunner({
      config: config(),
      db: database(),
      toolDb: database(),
      store: {
        async save(report) {
          saved.push(report);
        },
        async saveProposal() {},
      },
      publish: async (report) => {
        published.push(report);
      },
      notify: async (report) => {
        notified.push(report);
      },
      news: { provider, cache: new InMemoryNewsCache(), credits },
      providers: providers(),
      invoke: invoke(),
      now: () => now,
      clock: () => now.getTime(),
    });

    const report = await runner.run({ alert, source: 'live', trigger: 'alert' });

    expect(investigationReportSchema.safeParse(report).success).toBe(true);
    expect(report.alertId).toBe(alert.alertId);
    expect(report.trace.length).toBeGreaterThan(0);
    expect(saved).toHaveLength(1);
    expect(published).toHaveLength(1);
    expect(notified).toHaveLength(1);
    expect(report.degradedFlags).not.toContain('news_unconfigured');
  });

  it('uses a request-scoped investigation id for manual runs', async () => {
    const published: InvestigationReport[] = [];
    const runner = createInvestigationRunner({
      config: config(),
      db: database(),
      toolDb: database(),
      store: {
        async save() {},
        async saveProposal() {},
      },
      publish: async (report) => {
        published.push(report);
      },
      notify: async () => undefined,
      news: { provider, cache: new InMemoryNewsCache(), credits },
      providers: providers(),
      invoke: invoke(),
      now: () => now,
      clock: () => now.getTime(),
    });

    const report = await runner.run({
      alert,
      source: 'live',
      trigger: 'manual',
      investigationId: 'alert-1:manual:req-1',
    });

    expect(report.investigationId).toBe('alert-1:manual:req-1');
    expect(published[0]?.investigationId).toBe('alert-1:manual:req-1');
  });

  it('does not publish when persistence fails', async () => {
    const publish = vi.fn(async () => undefined);
    const metrics = createAgentsMetrics();
    const runner = createInvestigationRunner({
      config: config(),
      db: database(),
      toolDb: database(),
      store: {
        async save() {
          throw new Error('insert failed');
        },
        async saveProposal() {},
      },
      publish,
      notify: async () => undefined,
      news: { provider, cache: new InMemoryNewsCache(), credits },
      providers: providers(),
      invoke: invoke(),
      now: () => now,
      clock: () => now.getTime(),
      metrics,
    });

    await expect(runner.run({ alert, source: 'live', trigger: 'manual' })).rejects.toThrow(
      /insert failed/,
    );
    expect(publish).not.toHaveBeenCalled();
    const text = await metrics.registry.metrics();
    expect(text).toContain('agents_investigations_total{status="failed",trigger="manual"} 1');
  });
});
