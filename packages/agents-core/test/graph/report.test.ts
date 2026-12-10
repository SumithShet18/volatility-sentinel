import { describe, expect, it } from 'vitest';
import { investigationReportSchema, type AgentId, type Finding } from '@volsentry/schemas';
import {
  MemoryHandoffStore,
  MemoryPlanStore,
  MemoryTraceStore,
  buildInvestigationGraph,
  buildInvestigationReport,
  buildRecommendedActions,
  runInvestigation,
  type AlertSignal,
  type InvestigationGraphDeps,
  type InvestigationStateType,
  type RoutingSignals,
  type SpecialistOutcome,
  type SpecialistRequest,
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
  ts: '2022-11-09T12:00:00.000Z',
  episodeStart: '2022-11-09T11:45:00.000Z',
  z: 6,
};

const signals: RoutingSignals = { volumeRatio: 1, elevatedPeers: 0, newsConfigured: false };

function finding(agent: AgentId): Finding {
  return {
    agent,
    summary: `${agent} summary`,
    confidence: 0.8,
    evidence: [],
    toolCalls: [],
  };
}

function outcome(agent: AgentId, overrides: Partial<SpecialistOutcome> = {}): SpecialistOutcome {
  return {
    finding: finding(agent),
    signal: 'neutral',
    steps: [{ toolCalls: [], usage: { inputTokens: 10, outputTokens: 5 } }],
    usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.0001 },
    ...overrides,
  };
}

function harness(duplicateAnalogueExecution = false): InvestigationGraphDeps {
  const plans = new MemoryPlanStore();
  const traces = new MemoryTraceStore();
  const handoffs = new MemoryHandoffStore();
  const specialist: SpecialistRunner = async (request: SpecialistRequest) => {
    if (request.agent === 'historical_analogue') {
      const execution = {
        toolCallId: 'call-1',
        name: 'find_similar_episodes',
        args: { symbol: 'BTCUSDT' },
        output: {
          symbol: 'BTCUSDT',
          analogues: [
            {
              episodeId: 'ep-1',
              start: '2020-03-12T12:00:00.000Z',
              distance: 0.2,
              maxTier: 'High',
              durationMinutes: 90,
              forwardReturns: { h1: 0.01, h4: null, h24: -0.02 },
            },
          ],
        },
        outputHash: 'hash',
        latencyMs: 4,
        ok: true,
      } as const;
      return outcome(request.agent, {
        // A schema retry re-runs the tool, so the same episode can appear twice.
        executions: duplicateAnalogueExecution
          ? [execution, { ...execution, toolCallId: 'call-2' }]
          : [execution],
      });
    }
    return outcome(request.agent);
  };

  return {
    specialist,
    plans,
    traces,
    handoffs,
    routing,
    risk,
    guardrails: { groundednessTolerance: 0.01, maxRiskAdjustment: 15 },
    policyVersion: 'report-test',
    now: () => new Date('2026-12-09T00:00:00.000Z'),
    newId: (() => {
      let next = 0;
      return () => `id-${++next}`;
    })(),
  };
}

async function terminalState(): Promise<InvestigationStateType> {
  return runInvestigation(
    buildInvestigationGraph(harness()),
    { alert, signals, trigger: 'alert' },
    'thread-report',
  );
}

describe('investigation report builder', () => {
  it('builds a schema-valid report from terminal graph state', async () => {
    const state = await terminalState();
    const report = buildInvestigationReport({
      investigationId: 'inv-1',
      trigger: 'alert',
      createdAt: '2026-12-09T00:00:00.000Z',
      state,
      durationMs: 120,
    });

    expect(investigationReportSchema.safeParse(report).success).toBe(true);
    expect(report.investigationId).toBe('inv-1');
    expect(report.alertId).toBe(alert.alertId);
    expect(report.route.selected).toContain('risk_assessor');
    expect(report.recommendedActions.length).toBeGreaterThan(0);
    expect(report.thresholdProposal).toBeNull();
    expect(report.degradedFlags).toContain('news_unconfigured');
  });

  it('carries analogues from find_similar_episodes and sums trace usage', async () => {
    const state = await terminalState();
    const report = buildInvestigationReport({
      investigationId: 'inv-2',
      trigger: 'alert',
      createdAt: '2026-12-09T00:00:00.000Z',
      state,
      durationMs: 120,
    });

    expect(report.analogues).toEqual([
      {
        episodeId: 'ep-1',
        symbol: 'BTCUSDT',
        start: '2020-03-12T12:00:00.000Z',
        distance: 0.2,
        forwardReturns: { h1: 0.01, h4: null, h24: -0.02 },
      },
    ]);
    const expectedTokens = state.trace.reduce((total, entry) => total + entry.tokens, 0);
    expect(report.usage.tokens).toBe(expectedTokens);
    expect(report.trace.some((entry) => entry.node === 'reporter')).toBe(true);
    expect(report.trace.some((entry) => entry.node === 'supervisor')).toBe(true);
  });

  it('keeps one analogue per episode when a schema retry reruns the tool', async () => {
    const state = await runInvestigation(
      buildInvestigationGraph(harness(true)),
      { alert, signals, trigger: 'alert' },
      'thread-report-duplicate',
    );
    const report = buildInvestigationReport({
      investigationId: 'inv-duplicate',
      trigger: 'alert',
      createdAt: '2026-12-09T00:00:00.000Z',
      state,
      durationMs: 120,
    });

    expect(report.analogues.map((analogue) => analogue.episodeId)).toEqual(['ep-1']);
  });

  it('refuses to invent a report when a terminal node is missing', async () => {
    const state = await terminalState();
    expect(() =>
      buildInvestigationReport({
        investigationId: 'inv-3',
        trigger: 'alert',
        createdAt: '2026-12-09T00:00:00.000Z',
        state: { ...state, risk: null },
        durationMs: 0,
      }),
    ).toThrow(/risk assessment/);
  });

  it('recommends monitoring, flag review and no unsupported catalyst', async () => {
    const state = await terminalState();
    const actions = buildRecommendedActions(state);
    expect(actions[0]).toContain('Continue monitoring BTCUSDT');
    expect(actions.join(' ')).toContain('degraded');
    // The policy route never ran news intelligence here, and the action says so.
    expect(actions.join(' ')).toContain('News intelligence was not run');
  });

  it('separates a skipped news run from a news run with no result', async () => {
    const state = await terminalState();
    if (state.route === null) throw new Error('the terminal state must carry a route');
    const withNews: InvestigationStateType = {
      ...state,
      route: { ...state.route, selected: [...state.route.selected, 'news_intelligence'] },
    };
    expect(buildRecommendedActions(withNews).join(' ')).toContain(
      'News intelligence ran and found no dated evidence',
    );
    expect(buildRecommendedActions(state).join(' ')).toContain(
      'News intelligence was not run for this episode',
    );
  });
});
