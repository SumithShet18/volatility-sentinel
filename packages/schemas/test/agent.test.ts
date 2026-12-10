import { describe, expect, it } from 'vitest';
import {
  agentPlanSchema,
  agentTraceSchema,
  handoffSchema,
  investigationEventSchema,
  investigationReportSchema,
  investigationRequestSchema,
  llmUsageSchema,
} from '../src/index.js';

const ts = '2026-10-01T00:00:59.999Z';

const validPlan = {
  planId: 'plan-1',
  investigationId: 'inv-1',
  createdAt: ts,
  revision: 0,
  selectedBy: 'policy',
  goals: [
    {
      id: 'establish-significance',
      description: 'Establish whether the move is a regime break',
      priority: 1,
      status: 'planned',
    },
  ],
  specialists: ['anomaly_investigator', 'risk_assessor', 'reporter'],
  rationale: 'Mandatory route required by policy.',
  policyVersion: 'policy-1',
};

const validHandoff = {
  handoffId: 'handoff-1',
  investigationId: 'inv-1',
  fromAgent: 'anomaly_investigator',
  toAgent: 'market_analyst',
  reason: 'Need cross-asset correlation to test for an idiosyncratic move.',
  depth: 1,
  status: 'accepted',
  createdAt: ts,
};

const validTrace = {
  traceId: 'trace-1',
  investigationId: 'inv-1',
  agent: 'verifier',
  node: 'verifier',
  startedAt: ts,
  durationMs: 12,
  status: 'completed',
  toolCalls: [
    {
      toolCallId: 'call-1',
      name: 'get_vol_stats',
      args: { symbol: 'BTCUSDT', asOf: ts },
      output: { vol15m: 0.002 },
      outputHash: 'abc123',
      latencyMs: 4,
      ok: true,
    },
  ],
  llmCalls: 1,
  inputTokens: 100,
  outputTokens: 20,
  costUsd: 0.0001,
  degraded: false,
  provider: 'gemini',
  model: 'gemini-2.5-flash',
};

describe('agent plan schema', () => {
  it('accepts a stored plan and all revisions up to one', () => {
    expect(agentPlanSchema.safeParse(validPlan).success).toBe(true);
    expect(agentPlanSchema.safeParse({ ...validPlan, revision: 1 }).success).toBe(true);
    expect(agentPlanSchema.safeParse({ ...validPlan, revision: 2 }).success).toBe(false);
  });

  it('rejects an empty goal list', () => {
    expect(agentPlanSchema.safeParse({ ...validPlan, goals: [] }).success).toBe(false);
  });
});

describe('handoff schema', () => {
  it('accepts a bounded peer handoff', () => {
    expect(handoffSchema.safeParse(validHandoff).success).toBe(true);
  });

  it('rejects self-handoffs and depths above three', () => {
    expect(
      handoffSchema.safeParse({ ...validHandoff, toAgent: 'anomaly_investigator' }).success,
    ).toBe(false);
    // Depth 3 is stored so a refused request is evidence; execution caps at 2.
    expect(handoffSchema.safeParse({ ...validHandoff, depth: 3 }).success).toBe(true);
    expect(handoffSchema.safeParse({ ...validHandoff, depth: 4 }).success).toBe(false);
  });
});

describe('agent trace schema', () => {
  it('accepts the verifier and full tool inputs and outputs', () => {
    expect(agentTraceSchema.safeParse(validTrace).success).toBe(true);
  });

  it('rejects a negative token count', () => {
    expect(agentTraceSchema.safeParse({ ...validTrace, outputTokens: -1 }).success).toBe(false);
  });

  it('allows the verifier in the compact report trace', () => {
    const report = {
      schemaVersion: '1.0',
      investigationId: 'inv-1',
      alertId: 'alert-1',
      symbol: 'BTCUSDT',
      trigger: 'alert',
      createdAt: ts,
      headline: 'Volatility spike',
      risk: {
        level: 'High',
        score: 70,
        deterministic: 70,
        adjustment: 0,
        justification: 'Deterministic score from detector evidence.',
      },
      executiveSummary: 'Short-lived volatility spike.',
      findings: [],
      analogues: [],
      sources: [],
      recommendedActions: [],
      thresholdProposal: null,
      route: {
        mandatory: ['anomaly_investigator', 'risk_assessor', 'reporter'],
        selected: ['anomaly_investigator', 'risk_assessor', 'reporter'],
        llmAdditions: [],
        shortCircuited: false,
        rechecks: 0,
      },
      trace: [
        {
          node: 'verifier',
          startedAt: ts,
          durationMs: 1,
          status: 'completed',
          toolCalls: 0,
          tokens: 0,
          costUsd: 0,
        },
      ],
      groundedness: { score: 1, checkedNumbers: 0, ungroundedNumbers: [] },
      degradedFlags: [],
      usage: { tokens: 0, costUsd: 0 },
      durationMs: 12,
    };
    expect(investigationReportSchema.safeParse(report).success).toBe(true);
  });
});

describe('progress, request and usage schemas', () => {
  it('accepts a progress event', () => {
    expect(
      investigationEventSchema.safeParse({
        investigationId: 'inv-1',
        alertId: 'alert-1',
        symbol: 'BTCUSDT',
        seq: 0,
        eventId: 7,
        type: 'plan_created',
        stage: 'planned',
        node: 'supervisor',
        summary: 'Plan stored before specialists run.',
        payload: { route: ['anomaly_investigator', 'risk_assessor', 'reporter'] },
        degraded: false,
        ts,
      }).success,
    ).toBe(true);
  });

  it('accepts a manual investigation request and rejects an unknown alert type', () => {
    expect(
      investigationRequestSchema.safeParse({
        requestId: 'req-1',
        alertId: 'alert-1',
        alertType: 'open',
        symbol: 'BTCUSDT',
        requestedBy: 'admin',
        requestedAt: ts,
        trigger: 'manual',
        source: 'live',
      }).success,
    ).toBe(true);
    expect(
      investigationRequestSchema.safeParse({
        requestId: 'req-1',
        alertId: 'alert-1',
        alertType: 'unknown',
        symbol: 'BTCUSDT',
        requestedBy: 'admin',
        requestedAt: ts,
        trigger: 'manual',
        source: 'live',
      }).success,
    ).toBe(false);
  });

  it('accepts per-call usage', () => {
    expect(
      llmUsageSchema.safeParse({
        callId: 'call-1',
        investigationId: 'inv-1',
        node: 'anomaly_investigator',
        provider: 'gemini',
        model: 'gemini-2.5-flash',
        inputTokens: 100,
        outputTokens: 20,
        costUsd: 0.0001,
        latencyMs: 350,
        createdAt: ts,
      }).success,
    ).toBe(true);
  });
});
