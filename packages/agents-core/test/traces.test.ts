import { describe, expect, it } from 'vitest';
import type { InvocationStep } from '../src/provider.js';
import { buildAgentTrace, buildToolInvocations } from '../src/traces.js';
import { hashToolOutput } from '../src/tools/stats.js';
import type { ToolExecution } from '../src/tools/types.js';

const step: InvocationStep = {
  toolCalls: [
    {
      toolCallId: 'call-1',
      toolName: 'get_vol_stats',
      input: { symbol: 'BTCUSDT' },
      output: { current: { z: 6 }, samples: 96 },
    },
    {
      toolCallId: 'call-2',
      toolName: 'get_recent_alerts',
      input: { days: 30 },
      output: { alerts: [] },
    },
  ],
  usage: { inputTokens: 120, outputTokens: 30 },
};

function execution(overrides: Partial<ToolExecution> = {}): ToolExecution {
  return {
    toolCallId: 'call-1',
    name: 'get_vol_stats',
    args: { symbol: 'BTCUSDT' },
    output: { current: { z: 6 }, samples: 96 },
    outputHash: 'recorded-hash',
    latencyMs: 12,
    ok: true,
    ...overrides,
  };
}

describe('trace capture from model steps', () => {
  it('records a tool call from the model step even without an executor log', () => {
    const invocations = buildToolInvocations([step]);

    expect(invocations).toHaveLength(2);
    const first = invocations[0]!;
    expect(first.toolCallId).toBe('call-1');
    expect(first.name).toBe('get_vol_stats');
    expect(first.output).toEqual({ current: { z: 6 }, samples: 96 });
    expect(first.outputHash).toBe(hashToolOutput({ current: { z: 6 }, samples: 96 }));
    expect(first.latencyMs).toBe(0);
    expect(first.inputTokens).toBe(120);
    expect(first.outputTokens).toBe(30);
    expect(first.ok).toBe(true);
  });

  it('uses the executor measurement when the call was actually executed', () => {
    const invocations = buildToolInvocations([step], [execution()]);

    expect(invocations[0]).toMatchObject({
      toolCallId: 'call-1',
      outputHash: 'recorded-hash',
      latencyMs: 12,
    });
    expect(invocations[1]?.latencyMs).toBe(0);
  });

  it('records a failed execution with its error', () => {
    const invocations = buildToolInvocations(
      [step],
      [execution({ ok: false, output: undefined, error: 'timeout' })],
    );

    expect(invocations[0]).toMatchObject({ ok: false, error: 'timeout' });
  });

  it('builds a valid trace whose tokens come from the model steps', () => {
    const trace = buildAgentTrace({
      traceId: 'trace-1',
      investigationId: 'inv-1',
      agent: 'anomaly_investigator',
      startedAt: '2026-12-08T00:00:00.000Z',
      durationMs: 250,
      status: 'completed',
      steps: [step],
      executions: [execution()],
      provider: 'gemini',
      model: 'configured-model',
    });

    expect(trace).toMatchObject({
      traceId: 'trace-1',
      agent: 'anomaly_investigator',
      node: 'anomaly_investigator',
      llmCalls: 1,
      inputTokens: 120,
      outputTokens: 30,
      degraded: false,
      provider: 'gemini',
    });
    expect(trace.toolCalls).toHaveLength(2);
  });

  it('prefers authoritative totals from the usage ledger over step sums', () => {
    const trace = buildAgentTrace({
      traceId: 'trace-2',
      investigationId: 'inv-1',
      agent: 'reporter',
      startedAt: '2026-12-08T00:00:00.000Z',
      durationMs: 10,
      status: 'degraded',
      steps: [step],
      usage: { inputTokens: 999, outputTokens: 111, costUsd: 0.0042 },
      degraded: true,
      error: 'schema retry exhausted',
    });

    expect(trace.inputTokens).toBe(999);
    expect(trace.outputTokens).toBe(111);
    expect(trace.costUsd).toBe(0.0042);
    expect(trace.degraded).toBe(true);
    expect(trace.error).toBe('schema retry exhausted');
  });
});
