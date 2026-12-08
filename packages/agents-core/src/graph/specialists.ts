import { z } from 'zod';
import {
  agentIdSchema,
  evidenceSchema,
  type AgentId,
  type AgentTraceStatus,
  type Finding,
  type Source,
} from '@volsentry/schemas';
import type { AgentCompletion, AgentRequest, AgentRunner, InvocationStep } from '../provider.js';
import { createAiTools, toolsForAgent } from '../tools/index.js';
import type { ToolContext, ToolExecution } from '../tools/types.js';
import type { SpecialistOutcome, SpecialistRequest, SpecialistRunner } from './types.js';

/** One shared stance vocabulary keeps the re-check rule deterministic. */
export const stanceSchema = z.enum(['significant', 'not_significant', 'neutral']);
export type Stance = z.infer<typeof stanceSchema>;

const answerSchema = z
  .object({
    summary: z.string().min(1),
    confidence: z.number().min(0).max(1),
    signal: stanceSchema.default('neutral'),
    evidence: z.array(evidenceSchema).default([]),
    handoffs: z
      .array(
        z
          .object({
            toAgent: agentIdSchema,
            reason: z.string().min(1),
          })
          .strict(),
      )
      .max(1)
      .optional(),
  })
  .strict();

export type SpecialistAnswer = z.infer<typeof answerSchema>;

const DEFAULT_INSTRUCTIONS: Record<string, string> = {
  anomaly_investigator:
    'You decide whether a volatility break is a real regime change or noise. Compare the current state with the baseline and recent alerts. Return signal "significant" or "not_significant" with a calibrated confidence.',
  market_analyst:
    'You explain the move from price returns, volume and cross-asset behaviour. Return signal "significant" if price and volume confirm a real move, "not_significant" if they do not.',
  historical_analogue:
    'You compare the episode with closed historical episodes and prior investigations. Describe what happened next without claiming a forecast.',
  news_intelligence:
    'You look only for dated catalysts published before the alert. If no provider or no result is available, say so and use signal "neutral".',
};

function buildPrompt(request: SpecialistRequest): string {
  const findings = request.findings.map((finding) => ({
    agent: finding.agent,
    summary: finding.summary,
    confidence: finding.confidence,
  }));
  return [
    `Alert: ${JSON.stringify(request.alert)}`,
    `Signals: ${JSON.stringify(request.signals)}`,
    `Findings so far: ${JSON.stringify(findings)}`,
    request.reason === undefined ? '' : `Task: ${request.reason}`,
    'Use the tools available to you. Every number you cite must come from a tool output.',
    'Do not give trading advice. Do not invent a catalyst or a source.',
  ]
    .filter((line) => line.length > 0)
    .join('\n');
}

function toToolCall(execution: ToolExecution) {
  return {
    name: execution.name,
    args: execution.args,
    outputHash: execution.outputHash,
    latencyMs: execution.latencyMs,
    ok: execution.ok,
    ...(execution.error === undefined ? {} : { error: execution.error }),
  };
}

/** A model runner surface that `AgentRunner` satisfies. */
export interface SpecialistModelRunner {
  run<T>(request: AgentRequest<T> & { schema: z.ZodType<T> }): Promise<AgentCompletion<T>>;
}

export interface AgentSpecialistOptions {
  runner: AgentRunner | SpecialistModelRunner;
  toolContext: Omit<ToolContext, 'alert' | 'signal'>;
  /** Recorded on the tool context so replay tools stay anchored. */
  source: Source;
  instructions?: (agent: AgentId) => string;
}

/**
 * Real specialist node: binds the agent's deterministic tools, asks the model
 * for a structured answer, and keeps the model's own `steps` so the graph can
 * write one `agent_traces` row per call, including provider-executed calls that
 * never reached the local executor.
 */
export function createAgentSpecialistRunner(options: AgentSpecialistOptions): SpecialistRunner {
  return async (request): Promise<SpecialistOutcome> => {
    const executions: ToolExecution[] = [];
    const tools = createAiTools(
      toolsForAgent(request.agent),
      {
        ...options.toolContext,
        alert: { ...request.alert, source: options.source },
      },
      { onExecution: (execution) => executions.push(execution) },
    );

    const completion = await options.runner.run({
      node: request.agent,
      instructions:
        options.instructions?.(request.agent) ??
        DEFAULT_INSTRUCTIONS[request.agent] ??
        'Investigate the alert using the available tools.',
      prompt: buildPrompt(request),
      schema: answerSchema,
      tools: request.agent === 'reporter' ? undefined : tools,
      maxSteps: 4,
    });

    const answer = answerSchema.parse(completion.output);
    const finding: Finding = {
      agent: request.agent,
      summary: answer.summary,
      confidence: answer.confidence,
      evidence: answer.evidence,
      toolCalls: executions.map(toToolCall),
    };

    const status: AgentTraceStatus = 'completed';
    const steps: readonly InvocationStep[] = completion.steps;

    return {
      finding,
      signal: answer.signal,
      ...(answer.handoffs === undefined
        ? {}
        : {
            handoffs: answer.handoffs.map((handoff) => ({
              toAgent: handoff.toAgent,
              reason: handoff.reason,
              depth: 1,
            })),
          }),
      status,
      steps,
      executions,
      usage: {
        inputTokens: completion.usage.inputTokens,
        outputTokens: completion.usage.outputTokens,
        costUsd: completion.usage.costUsd,
      },
      provider: completion.provider,
      model: completion.model,
    };
  };
}
