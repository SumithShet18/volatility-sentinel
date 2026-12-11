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
      guardrails: { groundednessTolerance: 0.01, maxRiskAdjustment: 15 },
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
    // The stored route reports the re-check that actually ran.
    expect(state.route?.rechecks).toBe(1);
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

  it('refuses a handoff to itself or to a non-specialist node', async () => {
    const h = harness({
      anomaly_investigator: () =>
        outcome('anomaly_investigator', {
          signal: 'significant',
          handoffs: [
            { toAgent: 'supervisor', reason: 'ask the router', depth: 1 },
            { toAgent: 'anomaly_investigator', reason: 'loop', depth: 1 },
          ],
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
      'thread-handoff-invalid',
    );

    expect(h.calls.map((call) => call.agent)).toEqual([
      'anomaly_investigator',
      'historical_analogue',
    ]);
    // A self-handoff has no schema-valid record, so only the non-specialist
    // refusal is persisted; both refusals are still flagged.
    expect(state.handoffs).toHaveLength(1);
    expect(state.handoffs[0]).toMatchObject({
      fromAgent: 'anomaly_investigator',
      toAgent: 'supervisor',
      status: 'rejected',
    });
    expect(state.degradedFlags).toContain('handoff_rejected:supervisor');
    expect(state.degradedFlags).toContain('handoff_rejected:anomaly_investigator');
  });

  it('turns a failed specialist into a degraded finding instead of failing the run', async () => {
    const h = harness({
      anomaly_investigator: () => {
        throw new Error('malformed JSON from provider');
      },
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-degraded',
    );

    expect(state.status).toBe('degraded');
    expect(state.degradedFlags).toContain('anomaly_investigator_degraded');
    expect(
      state.findings.find((entry) => entry.agent === 'anomaly_investigator')?.summary,
    ).toContain('degraded');
    expect(state.risk).not.toBeNull();
    expect(state.draft?.groundedness.score).toBe(1);
  });

  it('rejects an ungrounded number and records it in the report draft', async () => {
    const bad = outcome('anomaly_investigator', { signal: 'significant' });
    bad.finding.summary = 'Volume is 99% above the baseline.';

    const h = harness({
      anomaly_investigator: () => bad,
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-ungrounded',
    );

    expect(state.degradedFlags).toContain('ungrounded_numbers:anomaly_investigator');
    expect(state.ungroundedNumbers).toContain('99%');
    expect(state.draft?.groundedness.score).toBeLessThan(1);
    expect(state.draft?.groundedness.ungroundedNumbers).toContain('99%');
  });

  it('rejects trading advice in agent text', async () => {
    const bad = outcome('anomaly_investigator', { signal: 'significant' });
    bad.finding.summary = 'You should buy BTC before the breakout.';

    const h = harness({
      anomaly_investigator: () => bad,
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-advice',
    );

    expect(state.degradedFlags).toContain('anomaly_investigator_trading_advice');
    expect(state.findings.map((entry) => entry.summary).join(' ')).not.toMatch(/\bbuy\b/i);
  });

  it('accepts only citations that came from the grounded search tool', async () => {
    const grounded = outcome('news_intelligence', { signal: 'catalyst' });
    grounded.steps = [
      {
        toolCalls: [
          {
            toolCallId: 'news-1',
            toolName: 'grounded_news_search',
            input: { asset: 'BTCUSDT' },
            output: {
              available: true,
              sources: [
                {
                  title: 'Exchange halts withdrawals',
                  url: 'https://news.example.com/exchange-halt',
                  publishedAt: '2022-11-09T10:00:00.000Z',
                },
              ],
            },
          },
        ],
        usage: { inputTokens: 10, outputTokens: 5 },
      },
    ];
    grounded.sources = [
      {
        title: 'Exchange halts withdrawals',
        url: 'https://news.example.com/exchange-halt',
        publishedAt: '2022-11-09T10:00:00.000Z',
      },
      { title: 'Invented', url: 'https://invented.example.com/story' },
    ];

    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: () => grounded,
    });

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-citations',
    );

    expect(state.degradedFlags).toContain('citation_rejected');
    expect(state.sources).toEqual([
      {
        title: 'Exchange halts withdrawals',
        url: 'https://news.example.com/exchange-halt',
        publishedAt: '2022-11-09T10:00:00.000Z',
      },
    ]);
    expect(state.draft?.sources).toEqual(state.sources);
  });

  it('applies a bounded, justified risk adjustment', async () => {
    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });
    const baseline = await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-risk-base',
    );
    const deterministic = baseline.risk?.score ?? 0;

    const adjusted = await runInvestigation(
      buildInvestigationGraph({
        ...h.deps,
        riskAdjuster: async () => ({ adjustment: 10, justification: 'Thin liquidity' }),
      }),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-risk-adjusted',
    );

    expect(adjusted.risk?.deterministic).toBe(deterministic);
    expect(adjusted.risk?.adjustment).toBe(10);
    expect(adjusted.risk?.score).toBe(Math.min(100, deterministic + 10));
    expect(adjusted.risk?.justification).toBe('Thin liquidity');
  });

  it('rejects an out-of-range risk adjustment and keeps the deterministic score', async () => {
    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });

    const state = await runInvestigation(
      buildInvestigationGraph({
        ...h.deps,
        riskAdjuster: async () => ({ adjustment: 30, justification: 'Too much' }),
      }),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-risk-rejected',
    );

    expect(state.degradedFlags).toContain('risk_adjustment_rejected');
    expect(state.risk?.adjustment).toBe(0);
    expect(state.risk?.score).toBe(state.risk?.deterministic);
  });

  it('flags a broken risk assessor separately from a rejected adjustment', async () => {
    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });

    const state = await runInvestigation(
      buildInvestigationGraph({
        ...h.deps,
        riskAssessor: async () => {
          throw new Error('provider unavailable');
        },
      }),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-risk-assessor-down',
    );

    const trace = h.traces.traces.find((entry) => entry.agent === 'risk_assessor');
    expect(state.degradedFlags).toContain('risk_assessor_degraded');
    expect(state.degradedFlags).not.toContain('risk_adjustment_rejected');
    expect(state.risk?.adjustment).toBe(0);
    expect(trace?.error).toContain('provider unavailable');
  });

  it('records the real guardrail reason when the risk assessor adjustment is rejected', async () => {
    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });

    const state = await runInvestigation(
      buildInvestigationGraph({
        ...h.deps,
        riskAssessor: async () => ({
          adjustment: 30,
          justification: 'Too much',
          usage: { inputTokens: 12, outputTokens: 4, costUsd: 0.0002 },
        }),
      }),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-risk-assessor-guardrail',
    );

    const trace = h.traces.traces.find((entry) => entry.agent === 'risk_assessor');
    expect(state.degradedFlags).toContain('risk_adjustment_rejected');
    expect(state.degradedFlags).not.toContain('risk_assessor_degraded');
    expect(trace?.error).toContain('risk adjustment rejected by guardrail');
    // The model's measured usage survives the rejection.
    expect(trace?.inputTokens).toBe(12);
    expect(trace?.outputTokens).toBe(4);
  });

  it('lets the supervisor add specialists but never remove a policy one', async () => {
    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });
    h.deps.supervisor = async () => ({
      additions: ['market_analyst', 'news_intelligence'],
      rationale: 'the evidence needs price and news context',
    });

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      {
        alert: alert({ tier: 'Elevated' }),
        signals: signals({ volumeRatio: 1, elevatedPeers: 1 }),
        trigger: 'alert',
      },
      'thread-supervisor-additions',
    );

    expect(state.route?.selected).toEqual([
      'anomaly_investigator',
      'market_analyst',
      'historical_analogue',
      'news_intelligence',
      'risk_assessor',
      'reporter',
    ]);
    expect(state.route?.llmAdditions).toEqual(['market_analyst', 'news_intelligence']);
    expect(state.route?.selected).toContain('historical_analogue');
    expect(h.plans.plans[0]?.selectedBy).toBe('supervisor');
    expect(h.traces.traces.some((trace) => trace.agent === 'supervisor')).toBe(true);
  });

  it('falls back to the policy route when the supervisor fails', async () => {
    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      historical_analogue: neutral('historical_analogue'),
    });
    h.deps.supervisor = async () => {
      throw new Error('provider down');
    };

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      {
        alert: alert({ tier: 'Elevated' }),
        signals: signals({ volumeRatio: 1, elevatedPeers: 1 }),
        trigger: 'alert',
      },
      'thread-supervisor-degraded',
    );

    expect(state.degradedFlags).toContain('supervisor_degraded');
    expect(h.plans.plans[0]?.selectedBy).toBe('policy');
    expect(state.route?.selected).toEqual([
      'anomaly_investigator',
      'historical_analogue',
      'risk_assessor',
      'reporter',
    ]);
  });

  it('applies a model risk assessor adjustment and records its trace', async () => {
    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });
    const baseline = await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-assessor-base',
    );
    const deterministic = baseline.risk?.deterministic ?? 0;

    const state = await runInvestigation(
      buildInvestigationGraph({
        ...h.deps,
        riskAssessor: async () => ({
          adjustment: 5,
          justification: 'Market and news findings agree on elevated severity.',
          usage: { inputTokens: 30, outputTokens: 12, costUsd: 0.0003 },
          provider: 'gemini',
          model: 'test-model',
        }),
      }),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-assessor-model',
    );

    expect(state.risk?.adjustment).toBe(5);
    expect(state.risk?.score).toBe(Math.min(100, deterministic + 5));
    const trace = h.traces.traces.find((entry) => entry.agent === 'risk_assessor');
    expect(trace?.inputTokens).toBe(30);
    expect(trace?.outputTokens).toBe(12);
  });

  it('rejects a model risk assessor that exceeds the bound', async () => {
    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });

    const state = await runInvestigation(
      buildInvestigationGraph({
        ...h.deps,
        riskAssessor: async () => ({
          adjustment: 40,
          justification: 'Way beyond the bound',
        }),
      }),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-assessor-rejected',
    );

    expect(state.degradedFlags).toContain('risk_adjustment_rejected');
    expect(state.risk?.adjustment).toBe(0);
  });

  it('uses a grounded model reporter and falls back on trading advice', async () => {
    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });
    h.deps.reporter = async (request) => ({
      headline: `${request.alert.symbol} volatility review`,
      executiveSummary: 'Four specialists reviewed the move with one risk assessment.',
      usage: { inputTokens: 15, outputTokens: 6, costUsd: 0.0001 },
      provider: 'gemini',
      model: 'test-model',
    });

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-reporter-model',
    );

    expect(state.draft?.headline).toBe('BTCUSDT volatility review');
    expect(state.draft?.executiveSummary).toBe(
      'Four specialists reviewed the move with one risk assessment.',
    );
    expect(h.traces.traces.some((trace) => trace.agent === 'reporter')).toBe(true);
  });

  it('keeps reporter prose that restates specialist evidence and a clock time', async () => {
    const significant = outcome('anomaly_investigator', { signal: 'significant' });
    significant.finding.evidence = [
      { tool: 'get_recent_alerts', claim: 'The episode lasted 19 minutes', value: 19 },
    ];

    const h = harness({
      anomaly_investigator: () => significant,
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });
    h.deps.reporter = async () => ({
      headline: 'BTCUSDT volatility closed at 12:00 UTC',
      executiveSummary: 'The episode lasted 19 minutes.',
      usage: { inputTokens: 15, outputTokens: 6, costUsd: 0.0001 },
    });

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-reporter-evidence',
    );

    expect(state.degradedFlags).not.toContain('reporter_ungrounded');
    expect(state.draft?.headline).toBe('BTCUSDT volatility closed at 12:00 UTC');
    expect(state.draft?.executiveSummary).toBe('The episode lasted 19 minutes.');
  });

  it('rejects a risk justification that cites a number the risk tools never returned', async () => {
    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });

    const state = await runInvestigation(
      buildInvestigationGraph({
        ...h.deps,
        riskAssessor: async () => ({
          adjustment: 5,
          justification: 'The deterministic score of 60 already covers the elevated z-score.',
        }),
      }),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-risk-ungrounded',
    );

    const trace = h.traces.traces.find((entry) => entry.agent === 'risk_assessor');
    expect(state.degradedFlags).toContain('risk_adjustment_rejected');
    expect(state.risk?.adjustment).toBe(0);
    expect(state.risk?.score).toBe(state.risk?.deterministic);
    expect(trace?.error).toContain('ungrounded numbers: 60');
  });

  it('accepts a risk justification that quotes the alert inputs', async () => {
    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });

    const state = await runInvestigation(
      buildInvestigationGraph({
        ...h.deps,
        riskAssessor: async () => ({
          adjustment: 5,
          justification: 'A z-score of 6 with a volume ratio of 1 justifies a small increase.',
        }),
      }),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-risk-grounded',
    );

    const trace = h.traces.traces.find((entry) => entry.agent === 'risk_assessor');
    expect(state.degradedFlags).not.toContain('risk_adjustment_rejected');
    expect(state.risk?.adjustment).toBe(5);
    expect(trace?.status).toBe('completed');
  });

  it('keeps the reporter trace green when only an earlier node degraded', async () => {
    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });
    h.deps.supervisor = async () => {
      throw new Error('provider down');
    };
    h.deps.reporter = async (request) => ({
      headline: `${request.alert.symbol} volatility review`,
      executiveSummary: 'Four specialists reviewed the move with one risk assessment.',
      usage: { inputTokens: 15, outputTokens: 6, costUsd: 0.0001 },
    });

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-reporter-own-trace',
    );

    const reporterTrace = h.traces.traces.find((trace) => trace.agent === 'reporter');
    expect(reporterTrace?.status).toBe('completed');
    expect(state.degradedFlags).toContain('supervisor_degraded');
    // The investigation as a whole is still degraded.
    expect(state.status).toBe('degraded');
    expect(state.draft?.headline).toBe('BTCUSDT volatility review');
  });

  it('discards model report prose that gives trading advice', async () => {
    const h = harness({
      anomaly_investigator: () => outcome('anomaly_investigator', { signal: 'significant' }),
      market_analyst: () => outcome('market_analyst', { signal: 'supports' }),
      historical_analogue: neutral('historical_analogue'),
      news_intelligence: neutral('news_intelligence'),
    });
    h.deps.reporter = async () => ({
      headline: 'Buy BTCUSDT now',
      executiveSummary: 'Go long before the breakout continues.',
    });

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-reporter-advice',
    );

    expect(state.degradedFlags).toContain('reporter_trading_advice');
    expect(state.draft?.headline).not.toMatch(/\bbuy\b/i);
    expect(state.draft?.executiveSummary).not.toMatch(/\blong\b/i);
  });

  it('resumes from a checkpoint after a simulated crash mid-run', async () => {
    const saver = new MemorySaver();
    const calls: AgentId[] = [];
    let crash = true;

    const specialist: SpecialistRunner = async (request) => {
      calls.push(request.agent);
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
    const traces = new MemoryTraceStore();
    const deps: InvestigationGraphDeps = {
      ...base.deps,
      specialist,
      // Crash after the node ran but before its trace was stored; the
      // Supervisor checkpoint must survive and the node must re-run.
      traces: {
        async save(trace) {
          if (crash) {
            crash = false;
            throw new Error('simulated crash');
          }
          await traces.save(trace);
        },
      },
    };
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
