import { MemorySaver } from '@langchain/langgraph';
import { describe, expect, it } from 'vitest';
import type { AgentId, Finding } from '@volsentry/schemas';
import {
  MemoryHandoffStore,
  MemoryPlanStore,
  MemoryTraceStore,
  buildInvestigationGraph,
  resumeInvestigation,
  runInvestigation,
  type AlertSignal,
  type InvestigationGraphDeps,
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

function alert(overrides: Partial<AlertSignal> = {}): AlertSignal {
  return {
    alertId: 'BTCUSDT-open-1',
    alertType: 'open',
    symbol: 'BTCUSDT',
    tier: 'High',
    ts: '2022-11-09T12:00:00.000Z',
    episodeStart: '2022-11-09T11:45:00.000Z',
    z: 6,
    ...overrides,
  };
}

function signals(overrides: Partial<RoutingSignals> = {}): RoutingSignals {
  return { volumeRatio: 1, elevatedPeers: 0, newsConfigured: true, ...overrides };
}

function finding(agent: AgentId, options: { confidence?: number; summary?: string } = {}): Finding {
  return {
    agent,
    summary: options.summary ?? `${agent} summary`,
    confidence: options.confidence ?? 0.8,
    evidence: [{ tool: 'get_vol_stats', claim: 'measured' }],
    toolCalls: [],
  };
}

function outcome(
  agent: AgentId,
  options: {
    signal?: string;
    confidence?: number;
    handoffs?: SpecialistOutcome['handoffs'];
  } = {},
): SpecialistOutcome {
  return {
    finding: finding(agent, { confidence: options.confidence }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(options.handoffs === undefined ? {} : { handoffs: options.handoffs }),
    steps: [
      {
        toolCalls: [
          {
            toolCallId: `${agent}-call-1`,
            toolName: 'get_vol_stats',
            input: { symbol: 'BTCUSDT' },
            output: { z: 6 },
          },
        ],
        usage: { inputTokens: 10, outputTokens: 5 },
      },
    ],
    usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.0001 },
    provider: 'gemini',
    model: 'test-model',
  };
}

interface Harness {
  deps: InvestigationGraphDeps;
  plans: MemoryPlanStore;
  traces: MemoryTraceStore;
  handoffs: MemoryHandoffStore;
  calls: Array<{ agent: AgentId; reason?: string }>;
}

function harness(
  handlers: Partial<Record<AgentId, (request: SpecialistRequest) => SpecialistOutcome>>,
): Harness {
  const plans = new MemoryPlanStore();
  const traces = new MemoryTraceStore();
  const handoffs = new MemoryHandoffStore();
  const calls: Array<{ agent: AgentId; reason?: string }> = [];

  const specialist: SpecialistRunner = async (request) => {
    calls.push({
      agent: request.agent,
      ...(request.reason === undefined ? {} : { reason: request.reason }),
    });
    const handler = handlers[request.agent];
    if (!handler) throw new Error(`unexpected specialist ${request.agent}`);
    return handler(request);
  };

  return {
    deps: {
      specialist,
      plans,
      traces,
      handoffs,
      routing,
      risk,
      policyVersion: 'routing-test',
      now: () => new Date('2026-12-08T00:00:00.000Z'),
      newId: (() => {
        let next = 0;
        return () => `id-${++next}`;
      })(),
      shortCircuitConfidence: 0.75,
      conflictConfidence: 0.6,
    },
    plans,
    traces,
    handoffs,
    calls,
  };
}

const neutral = (agent: AgentId) => () => outcome(agent, { signal: 'neutral' });

describe('investigation graph', () => {
  it('short circuits after a confident "not significant" anomaly', async () => {
    const h = harness({
      anomaly_investigator: () =>
        outcome('anomaly_investigator', {
          signal: 'not_significant',
          confidence: 0.9,
        }),
      market_analyst: () => {
        throw new Error('market analyst must not run');
      },
      historical_analogue: () => {
        throw new Error('historical analogue must not run');
      },
      news_intelligence: () => {
        throw new Error('news must not run');
      },
    });

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      {
        alert: alert({ tier: 'Elevated' }),
        signals: signals({ volumeRatio: 3 }),
        trigger: 'alert',
      },
      'thread-short-circuit',
    );

    expect(h.calls.map((call) => call.agent)).toEqual(['anomaly_investigator']);
    expect(state.route?.shortCircuited).toBe(true);
    expect(state.route?.selected).toEqual(['anomaly_investigator', 'risk_assessor', 'reporter']);
    expect(h.plans.plans.map((plan) => plan.revision)).toEqual([0, 1]);
    expect(h.plans.plans[1]?.selectedBy).toBe('revision');
    expect(state.risk).not.toBeNull();
  });

  it('runs market, historical and news in parallel for a High single-asset move', async () => {
    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      market_analyst: () => {
        // The plan must exist before any specialist executes.
        expect(h.plans.plans).toHaveLength(1);
        return outcome('market_analyst', { signal: 'supports' });
      },
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: () => outcome('news_intelligence', { signal: 'catalyst' }),
    });

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-high-news',
    );

    expect(state.route?.selected).toEqual([
      'anomaly_investigator',
      'market_analyst',
      'historical_analogue',
      'news_intelligence',
      'risk_assessor',
      'reporter',
    ]);
    expect(state.route?.shortCircuited).toBe(false);
    expect(h.calls.map((call) => call.agent)).toEqual(
      expect.arrayContaining([
        'anomaly_investigator',
        'market_analyst',
        'historical_analogue',
        'news_intelligence',
      ]),
    );
    expect(h.plans.plans).toHaveLength(1);
    expect(h.traces.traces).toHaveLength(4);
    expect(state.joinedFindings).toBe(4);
    expect(state.handoffs).toHaveLength(0);
  });

  it('skips news for a systemic High move', async () => {
    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: () => {
        throw new Error('news must not run for a systemic move');
      },
    });

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals({ elevatedPeers: 2 }), trigger: 'alert' },
      'thread-systemic',
    );

    expect(state.route?.selected).not.toContain('news_intelligence');
    expect(h.calls.map((call) => call.agent)).not.toContain('news_intelligence');
    expect(state.joinedFindings).toBe(3);
  });

  it('skips news and flags degradation when no provider is configured', async () => {
    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: () => {
        throw new Error('news must not run without a provider');
      },
    });

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals({ newsConfigured: false }), trigger: 'alert' },
      'thread-no-news',
    );

    expect(state.route?.selected).not.toContain('news_intelligence');
    expect(state.degradedFlags).toContain('news_unconfigured');
    expect(state.status).toBe('degraded');
  });

  it('triggers exactly one re-check when the anomaly and market findings disagree', async () => {
    let marketRuns = 0;
    const h = harness({
      anomaly_investigator: () =>
        outcome('anomaly_investigator', { signal: 'significant', confidence: 0.9 }),
      market_analyst: (request) => {
        marketRuns += 1;
        // The re-check receives the conflict context and can still disagree.
        expect(request.reason === undefined || /disagree/i.test(request.reason)).toBe(true);
        return outcome('market_analyst', { signal: 'not_significant', confidence: 0.8 });
      },
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-conflict',
    );

    expect(marketRuns).toBe(2);
    expect(state.rechecks).toBe(1);
    expect(state.recheckTarget).toBeNull();
    expect(h.plans.plans).toHaveLength(1);
    expect(state.handoffs).toHaveLength(1);
    expect(state.handoffs[0]).toMatchObject({
      fromAgent: 'supervisor',
      toAgent: 'market_analyst',
      status: 'completed',
      depth: 1,
    });
    expect(state.handoffs[0]?.reason).toMatch(/disagree/i);
    // The join ran before the re-check, not again after it.
    expect(state.joinedFindings).toBe(4);
  });

  it('refuses a depth-3 handoff and still records it', async () => {
    const h = harness({
      anomaly_investigator: () =>
        outcome('anomaly_investigator', {
          signal: 'significant',
          handoffs: [{ toAgent: 'market_analyst', reason: 'delegate', depth: 3 }],
        }),
      historical_analogue: neutral('historical_analogue'),
      market_analyst: () => {
        throw new Error('a refused handoff must not run the target');
      },
    });

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      {
        alert: alert({ tier: 'Elevated' }),
        signals: signals({ volumeRatio: 1 }),
        trigger: 'alert',
      },
      'thread-handoff',
    );

    expect(h.calls.map((call) => call.agent)).toEqual([
      'anomaly_investigator',
      'historical_analogue',
    ]);
    expect(state.route?.selected).not.toContain('market_analyst');
    expect(state.handoffs).toHaveLength(1);
    expect(state.handoffs[0]).toMatchObject({
      fromAgent: 'anomaly_investigator',
      toAgent: 'market_analyst',
      status: 'rejected',
      depth: 3,
    });
    expect(state.degradedFlags).toContain('handoff_rejected:market_analyst');
    expect(h.plans.plans).toHaveLength(1);
  });

  it('resumes from a checkpoint after a simulated crash mid-run', async () => {
    const saver = new MemorySaver();
    const calls: AgentId[] = [];
    let crash = true;

    const specialist: SpecialistRunner = async (request) => {
      calls.push(request.agent);
      if (request.agent === 'anomaly_investigator' && crash) {
        crash = false;
        throw new Error('simulated crash');
      }
      if (request.agent === 'anomaly_investigator') {
        return outcome('anomaly_investigator', { signal: 'significant' });
      }
      if (request.agent === 'market_analyst') {
        return outcome('market_analyst', { signal: 'supports' });
      }
      if (request.agent === 'news_intelligence') {
        return outcome('news_intelligence', { signal: 'neutral' });
      }
      return neutral('historical_analogue')();
    };

    const base = harness({});
    const deps: InvestigationGraphDeps = { ...base.deps, specialist };
    const graph = buildInvestigationGraph(deps, saver);
    const input = { alert: alert(), signals: signals(), trigger: 'alert' as const };

    await expect(runInvestigation(graph, input, 'thread-resume')).rejects.toThrow(
      'simulated crash',
    );

    const resumed = await resumeInvestigation(graph, 'thread-resume');

    expect(resumed.status).toBe('completed');
    expect(resumed.risk).not.toBeNull();
    expect(resumed.draft?.agentCount).toBe(4);
    // The Supervisor checkpoint survived: it did not run a second time.
    expect(base.plans.plans).toHaveLength(1);
    expect(calls.filter((agent) => agent === 'anomaly_investigator')).toHaveLength(2);
    expect(calls.filter((agent) => agent === 'market_analyst')).toHaveLength(1);
    expect(calls.filter((agent) => agent === 'historical_analogue')).toHaveLength(1);
    expect(calls.filter((agent) => agent === 'news_intelligence')).toHaveLength(1);
  });
});
