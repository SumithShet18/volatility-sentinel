import {
  agentTraceSchema,
  toolInvocationSchema,
  type AgentId,
  type AgentTrace,
  type ToolInvocation,
} from '@volsentry/schemas';
import type { InvocationStep } from './provider.js';
import { hashToolOutput } from './tools/stats.js';
import type { ToolExecution } from './tools/types.js';

export interface TokenTotals {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface AgentTraceInput {
  traceId: string;
  investigationId: string;
  agent: AgentId;
  node?: string;
  startedAt: string;
  durationMs: number;
  status: AgentTrace['status'];
  steps?: readonly InvocationStep[];
  executions?: readonly ToolExecution[];
  /** Authoritative totals from the provider ledger; used instead of step sums. */
  usage?: TokenTotals;
  provider?: string;
  model?: string;
  degraded?: boolean;
  error?: string;
}

function sumSteps(steps: readonly InvocationStep[]): TokenTotals {
  return steps.reduce<TokenTotals>(
    (total, step) => ({
      inputTokens: total.inputTokens + step.usage.inputTokens,
      outputTokens: total.outputTokens + step.usage.outputTokens,
      costUsd: total.costUsd,
    }),
    { inputTokens: 0, outputTokens: 0, costUsd: 0 },
  );
}

/**
 * Turns the model's own step results into trace rows. The model decides which
 * tools ran and in what order; the executor record only supplies the measured
 * latency and the hash of the frozen output. A call that exists in the step but
 * not in the executor logs (for example a provider-executed tool) is still
 * recorded, with a hash computed from its output.
 *
 * Token fields are the usage of the step that selected the call. When a step
 * selects several tools, each row repeats that step's usage; the trace totals
 * stay authoritative.
 */
export function buildToolInvocations(
  steps: readonly InvocationStep[],
  executions: readonly ToolExecution[] = [],
): ToolInvocation[] {
  const byCallId = new Map(executions.map((execution) => [execution.toolCallId, execution]));
  const invocations: ToolInvocation[] = [];

  for (const step of steps) {
    for (const call of step.toolCalls) {
      const execution = byCallId.get(call.toolCallId);
      const output = call.output ?? execution?.output;
      invocations.push(
        toolInvocationSchema.parse({
          toolCallId: call.toolCallId,
          name: call.toolName,
          args:
            call.input !== null && typeof call.input === 'object' && !Array.isArray(call.input)
              ? (call.input as Record<string, unknown>)
              : {},
          ...(output === undefined ? {} : { output }),
          outputHash: execution?.outputHash || hashToolOutput(output ?? null),
          latencyMs: execution?.latencyMs ?? 0,
          inputTokens: step.usage.inputTokens,
          outputTokens: step.usage.outputTokens,
          ok: execution?.ok ?? true,
          ...(execution?.error === undefined ? {} : { error: execution.error }),
        }),
      );
    }
  }

  return invocations;
}

export function buildAgentTrace(input: AgentTraceInput): AgentTrace {
  const steps = input.steps ?? [];
  const totals = input.usage ?? sumSteps(steps);

  return agentTraceSchema.parse({
    traceId: input.traceId,
    investigationId: input.investigationId,
    agent: input.agent,
    node: input.node ?? input.agent,
    startedAt: input.startedAt,
    durationMs: input.durationMs,
    status: input.status,
    toolCalls: buildToolInvocations(steps, input.executions ?? []),
    llmCalls: steps.length,
    inputTokens: totals.inputTokens,
    outputTokens: totals.outputTokens,
    costUsd: totals.costUsd,
    degraded: input.degraded ?? false,
    ...(input.provider === undefined ? {} : { provider: input.provider }),
    ...(input.model === undefined ? {} : { model: input.model }),
    ...(input.error === undefined ? {} : { error: input.error }),
  });
}
