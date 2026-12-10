import { describe, expect, it } from 'vitest';
import { investigationReportSchema, type AgentId, type Finding } from '@volsentry/schemas';
import {
  AllProvidersFailedError,
  BudgetExceededError,
  StructuredOutputError,
} from '../../src/errors.js';
import {
  MemoryHandoffStore,
  MemoryPlanStore,
  MemoryTraceStore,
  buildInvestigationGraph,
  buildInvestigationReport,
  runInvestigation,
  type AlertSignal,
  type InvestigationGraphDeps,
  type RoutingSignals,
  type SpecialistOutcome,
  type SpecialistRunner,
} from '../../src/graph/index.js';

const routing = { marketElevatedVolumeRatio: 2, systemicPeerCount: 2 };
const risk = {
  weights: { z: 0.45, volume: 0.25, peers: 0.2, analogue: 0.1 },
  bands: { medium: 40, high: 65, critical: 85 },
  highZ: 5,
  peerDenominator: 2,
};

const alert: AlertSignal = {
  alertId: 'BTCUSDT-open-1',
  alertType: 'open',
  symbol: 'BTCUSDT',
  tier: 'High',
  ts: '2026-12-09T00:00:00.000Z',
  episodeStart: '2026-12-08T23:45:00.000Z',
  z: 6,
};

function finding(agent: AgentId): Finding {
  return {
    agent,
    summary: `${agent} reviewed the move.`,
    confidence: 0.8,
    evidence: [],
    toolCalls: [],
  };
}

function outcome(agent: AgentId): SpecialistOutcome {
  return {
    finding: finding(agent),
    signal: 'neutral',
    steps: [{ toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 } }],
    usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.000001 },
  };
}

function harness(fail: (agent: AgentId) => Error | undefined): InvestigationGraphDeps {
  const specialist: SpecialistRunner = async (request) => {
    const error = fail(request.agent);
    if (error !== undefined) throw error;
    return outcome(request.agent);
  };
  return {
    specialist,
    plans: new MemoryPlanStore(),
    traces: new MemoryTraceStore(),
    handoffs: new MemoryHandoffStore(),
    routing,
    risk,
    guardrails: { groundednessTolerance: 0.01, maxRiskAdjustment: 15 },
    policyVersion: 'failure-injection',
    now: () => new Date('2026-12-09T00:00:00.000Z'),
    newId: (() => {
      let next = 0;
      return () => `id-${++next}`;
    })(),
  };
}

const signals: RoutingSignals = { volumeRatio: 1, elevatedPeers: 0, newsConfigured: true };

async function reportFor(fail: (agent: AgentId) => Error | undefined, overrides = signals) {
  const state = await runInvestigation(
    buildInvestigationGraph(harness(fail)),
    { alert, signals: overrides, trigger: 'alert' },
    'thread-failure',
  );
  return buildInvestigationReport({
    investigationId: 'inv-failure',
    trigger: 'alert',
    createdAt: '2026-12-09T00:00:00.000Z',
    state,
    durationMs: 25,
  });
}

describe('failure injection produces valid, explicitly degraded reports', () => {
  it('degrades when every LLM provider is down', async () => {
    const report = await reportFor((agent) =>
      agent === 'anomaly_investigator'
        ? new AllProvidersFailedError([
            { provider: 'gemini', model: 'primary', error: '503 unavailable' },
            { provider: 'openrouter', model: 'fallback', error: 'timeout' },
          ])
        : undefined,
    );

    expect(investigationReportSchema.safeParse(report).success).toBe(true);
    expect(report.degradedFlags).toContain('anomaly_investigator_degraded');
    expect(
      report.findings.find((entry) => entry.agent === 'anomaly_investigator')?.summary,
    ).toContain('degraded');
  });

  it('degrades when structured output is malformed twice', async () => {
    const report = await reportFor((agent) =>
      agent === 'market_analyst'
        ? new StructuredOutputError('market_analyst', 2, 'summary: Required')
        : undefined,
    );

    expect(investigationReportSchema.safeParse(report).success).toBe(true);
    expect(report.degradedFlags).toContain('market_analyst_degraded');
  });

  it('degrades when a tool times out', async () => {
    const report = await reportFor((agent) =>
      agent === 'historical_analogue' ? new Error('tool timed out after 2500ms') : undefined,
    );

    expect(investigationReportSchema.safeParse(report).success).toBe(true);
    expect(report.degradedFlags).toContain('historical_analogue_degraded');
  });

  it('degrades when the investigation budget is exhausted', async () => {
    const report = await reportFor((agent) =>
      agent === 'anomaly_investigator'
        ? new BudgetExceededError('cost', 'Daily LLM cost cap would be exceeded')
        : undefined,
    );

    expect(investigationReportSchema.safeParse(report).success).toBe(true);
    expect(report.degradedFlags).toContain('anomaly_investigator_degraded');
  });

  it('reports an empty news result as no evidence, not a failure', async () => {
    const report = await reportFor(() => undefined, {
      volumeRatio: 1,
      elevatedPeers: 0,
      newsConfigured: false,
    });

    expect(investigationReportSchema.safeParse(report).success).toBe(true);
    expect(report.degradedFlags).toContain('news_unconfigured');
    expect(report.sources).toEqual([]);
    // The route never ran news intelligence, and the action says exactly that.
    expect(report.recommendedActions.join(' ')).toContain('News intelligence was not run');
  });
});
