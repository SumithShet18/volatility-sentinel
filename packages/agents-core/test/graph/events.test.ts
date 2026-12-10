import { describe, expect, it } from 'vitest';
import type { AgentId } from '@volsentry/schemas';
import {
  MemoryHandoffStore,
  MemoryPlanStore,
  MemoryTraceStore,
  buildInvestigationGraph,
  runInvestigation,
  type AlertSignal,
  type InvestigationGraphDeps,
  type RoutingSignals,
  type SpecialistOutcome,
  type SpecialistRequest,
  type SpecialistRunner,
} from '../../src/graph/index.js';
import type { InvestigationEventInput } from '../../src/events.js';

const routing = { marketElevatedVolumeRatio: 2, systemicPeerCount: 2 };

const risk = {
  weights: { z: 0.45, volume: 0.25, peers: 0.2, analogue: 0.1 },
  bands: { medium: 40, high: 65, critical: 85 },
  highZ: 5,
  peerDenominator: 2,
};

function alert(): AlertSignal {
  return {
    alertId: 'BTCUSDT-open-1',
    alertType: 'open',
    symbol: 'BTCUSDT',
    tier: 'High',
    ts: '2022-11-09T12:00:00.000Z',
    episodeStart: '2022-11-09T11:45:00.000Z',
    z: 6,
  };
}

function signals(): RoutingSignals {
  return { volumeRatio: 1, elevatedPeers: 0, newsConfigured: true };
}

function outcome(agent: AgentId): SpecialistOutcome {
  return {
    finding: {
      agent,
      summary: `${agent} summary`,
      confidence: 0.8,
      evidence: [{ tool: 'get_vol_stats', claim: 'measured' }],
      toolCalls: [],
    },
    signal: agent === 'anomaly_investigator' ? 'significant' : 'neutral',
    // A self-handoff is always refused. The refusal still has to reach the
    // live timeline, because the operator needs to see it.
    ...(agent === 'anomaly_investigator'
      ? {
          handoffs: [{ toAgent: 'anomaly_investigator' as AgentId, reason: 'need help', depth: 1 }],
        }
      : {}),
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
  events: InvestigationEventInput[];
}

function harness(): Harness {
  const events: InvestigationEventInput[] = [];
  const specialist: SpecialistRunner = async (request: SpecialistRequest) => outcome(request.agent);

  return {
    events,
    deps: {
      specialist,
      plans: new MemoryPlanStore(),
      traces: new MemoryTraceStore(),
      handoffs: new MemoryHandoffStore(),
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
      events: {
        async emit(event) {
          events.push(event);
        },
      },
    },
  };
}

describe('investigation progress events', () => {
  it('records the plan, every node and the end of the run', async () => {
    const h = harness();

    await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-events',
    );

    const types = h.events.map((event) => event.type);
    expect(types[0]).toBe('plan_created');
    expect(types).toContain('node_started');
    expect(types).toContain('node_finished');
    expect(types).toContain('handoff');
  });

  it('marks a refused handoff as degraded on the event', async () => {
    const h = harness();

    await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-events-handoff',
    );

    const handoff = h.events.find((event) => event.type === 'handoff');
    expect(handoff?.degraded).toBe(true);
    expect(handoff?.payload).toMatchObject({ status: 'rejected' });
  });

  it('names the investigation, the alert and the asset on every event', async () => {
    const h = harness();

    await runInvestigation(
      buildInvestigationGraph(h.deps),
      {
        alert: alert(),
        signals: signals(),
        trigger: 'alert',
        investigationId: 'thread-events-identity',
      },
      'thread-events-identity',
    );

    expect(h.events.length).toBeGreaterThan(0);
    for (const event of h.events) {
      expect(event.investigationId).toBe('thread-events-identity');
      expect(event.alertId).toBe('BTCUSDT-open-1');
      expect(event.symbol).toBe('BTCUSDT');
      expect(event.summary.length).toBeGreaterThan(0);
    }
  });

  it('never lets a failing event sink break the investigation', async () => {
    const h = harness();
    h.deps.events = {
      async emit() {
        throw new Error('event store is down');
      },
    };

    const state = await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert: alert(), signals: signals(), trigger: 'alert' },
      'thread-events-failure',
    );

    expect(state.risk).not.toBeNull();
    expect(state.findings.length).toBeGreaterThan(0);
  });
});
