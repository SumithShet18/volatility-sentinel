import { describe, expect, it } from 'vitest';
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
  type SpecialistRunner,
} from '../../src/graph/index.js';

const alert: AlertSignal = {
  alertId: 'BTCUSDT-open-1',
  alertType: 'open',
  symbol: 'BTCUSDT',
  tier: 'High',
  ts: '2026-12-09T00:00:00.000Z',
  episodeStart: '2026-12-08T23:45:00.000Z',
  z: 6,
};

const signals: RoutingSignals = { volumeRatio: 1, elevatedPeers: 0, newsConfigured: false };

function harness(): {
  deps: InvestigationGraphDeps;
  plans: MemoryPlanStore;
  traces: MemoryTraceStore;
} {
  const plans = new MemoryPlanStore();
  const traces = new MemoryTraceStore();
  const handoffs = new MemoryHandoffStore();
  const specialist: SpecialistRunner = async (request) =>
    ({
      finding: {
        agent: request.agent,
        summary: `${request.agent} reviewed the move.`,
        confidence: 0.8,
        evidence: [],
        toolCalls: [],
      },
      signal: 'neutral',
      steps: [{ toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 } }],
      usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 },
    }) satisfies SpecialistOutcome;

  return {
    deps: {
      specialist,
      plans,
      traces,
      handoffs,
      routing: { marketElevatedVolumeRatio: 2, systemicPeerCount: 2 },
      risk: {
        weights: { z: 0.45, volume: 0.25, peers: 0.2, analogue: 0.1 },
        bands: { medium: 40, high: 65, critical: 85 },
        highZ: 5,
        peerDenominator: 2,
      },
      guardrails: { groundednessTolerance: 0.01, maxRiskAdjustment: 15 },
      policyVersion: 'identity-test',
      now: () => new Date('2026-12-09T00:00:00.000Z'),
      newId: (() => {
        let next = 0;
        return () => `id-${++next}`;
      })(),
    },
    plans,
    traces,
  };
}

describe('investigation identity', () => {
  it('uses the alert id when no investigation id is supplied', async () => {
    const h = harness();
    await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert, signals, trigger: 'alert' },
      'thread-alert',
    );

    expect(h.plans.plans[0]?.investigationId).toBe(alert.alertId);
    expect(h.traces.traces[0]?.investigationId).toBe(alert.alertId);
  });

  it('uses the supplied investigation id for every persisted row', async () => {
    const h = harness();
    await runInvestigation(
      buildInvestigationGraph(h.deps),
      { alert, signals, trigger: 'manual', investigationId: 'alert-1:manual:req-1' },
      'alert-1:manual:req-1',
    );

    expect(h.plans.plans.every((plan) => plan.investigationId === 'alert-1:manual:req-1')).toBe(
      true,
    );
    expect(h.traces.traces.every((trace) => trace.investigationId === 'alert-1:manual:req-1')).toBe(
      true,
    );
  });
});
