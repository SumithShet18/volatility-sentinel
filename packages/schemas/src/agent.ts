import { z } from 'zod';
import { alertTypeSchema } from './alert.js';
import {
  isoTimestampSchema,
  nonNegativeNumberSchema,
  sourceSchema,
  symbolSchema,
} from './common.js';

/**
 * Every agent that can appear in a plan, trace or report. `verifier` is the
 * self-critique step from section 7.7; it is deliberately not part of the
 * mandatory route in `routeSchema`.
 */
export const agentIdSchema = z.enum([
  'supervisor',
  'anomaly_investigator',
  'market_analyst',
  'historical_analogue',
  'news_intelligence',
  'risk_assessor',
  'reporter',
  'verifier',
]);
export type AgentId = z.infer<typeof agentIdSchema>;

export const agentTraceStatusSchema = z.enum(['completed', 'skipped', 'degraded', 'failed']);
export type AgentTraceStatus = z.infer<typeof agentTraceStatusSchema>;

export const planGoalStatusSchema = z.enum(['planned', 'completed', 'skipped', 'degraded']);
export type PlanGoalStatus = z.infer<typeof planGoalStatusSchema>;

export const planGoalSchema = z
  .object({
    id: z.string().min(1),
    description: z.string().min(1),
    priority: z.number().int().min(1).max(9),
    status: planGoalStatusSchema,
  })
  .strict();

export type PlanGoal = z.infer<typeof planGoalSchema>;

/**
 * The Supervisor's explicit, stored plan. Revision 0 is written before any
 * specialist runs; revision 1 is the single permitted revision after findings.
 */
export const agentPlanSchema = z
  .object({
    planId: z.string().min(1),
    investigationId: z.string().min(1),
    createdAt: isoTimestampSchema,
    revision: z.number().int().min(0).max(1),
    selectedBy: z.enum(['policy', 'supervisor', 'revision']),
    goals: z.array(planGoalSchema).min(1),
    specialists: z.array(agentIdSchema),
    rationale: z.string().min(1),
    policyVersion: z.string().min(1),
  })
  .strict();

export type AgentPlan = z.infer<typeof agentPlanSchema>;

export const handoffStatusSchema = z.enum(['requested', 'accepted', 'completed', 'rejected']);
export type HandoffStatus = z.infer<typeof handoffStatusSchema>;

/** A bounded peer delegation. Execution is capped at depth 2; a depth-3 request is stored as rejected. */
export const handoffSchema = z
  .object({
    handoffId: z.string().min(1),
    investigationId: z.string().min(1),
    fromAgent: agentIdSchema,
    toAgent: agentIdSchema,
    reason: z.string().min(1),
    depth: z.number().int().min(1).max(3),
    status: handoffStatusSchema,
    createdAt: isoTimestampSchema,
  })
  .strict()
  .superRefine((handoff, ctx) => {
    if (handoff.fromAgent === handoff.toAgent) {
      ctx.addIssue({
        code: 'custom',
        path: ['toAgent'],
        message: 'A handoff must target a different agent',
      });
    }
  });

export type Handoff = z.infer<typeof handoffSchema>;

/** One LLM-selectable tool invocation, including inputs and the frozen output. */
export const toolInvocationSchema = z
  .object({
    toolCallId: z.string().min(1),
    name: z.string().min(1),
    args: z.record(z.string(), z.unknown()),
    output: z.unknown().optional(),
    outputHash: z.string().min(1),
    latencyMs: nonNegativeNumberSchema,
    /** Tokens attributed to the model step that selected this tool. */
    inputTokens: z.number().int().nonnegative().optional(),
    outputTokens: z.number().int().nonnegative().optional(),
    ok: z.boolean(),
    error: z.string().min(1).optional(),
  })
  .strict();

export type ToolInvocation = z.infer<typeof toolInvocationSchema>;

/** Detailed trace row. The report keeps the compact `traceEntrySchema`. */
export const agentTraceSchema = z
  .object({
    traceId: z.string().min(1),
    investigationId: z.string().min(1),
    agent: agentIdSchema,
    node: z.string().min(1),
    startedAt: isoTimestampSchema,
    durationMs: nonNegativeNumberSchema,
    status: agentTraceStatusSchema,
    toolCalls: z.array(toolInvocationSchema),
    llmCalls: z.number().int().nonnegative(),
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    costUsd: nonNegativeNumberSchema,
    degraded: z.boolean(),
    provider: z.string().min(1).optional(),
    model: z.string().min(1).optional(),
    error: z.string().min(1).optional(),
  })
  .strict();

export type AgentTrace = z.infer<typeof agentTraceSchema>;

export const investigationStageSchema = z.enum([
  'queued',
  'planned',
  'specialist_started',
  'specialist_completed',
  'recheck',
  'risk_assessed',
  'reporting',
  'verifying',
  'persisted',
  'publishing',
  'awaiting_approval',
  'completed',
  'degraded',
  'failed',
]);
export type InvestigationStage = z.infer<typeof investigationStageSchema>;

/** Progress event published while an investigation is running. */
export const investigationProgressSchema = z
  .object({
    investigationId: z.string().min(1),
    alertId: z.string().min(1),
    symbol: symbolSchema,
    stage: investigationStageSchema,
    agent: agentIdSchema.nullable(),
    message: z.string().min(1),
    at: isoTimestampSchema,
    planId: z.string().min(1).nullable(),
    route: z.array(agentIdSchema).nullable(),
    degraded: z.boolean(),
  })
  .strict();

export type InvestigationProgress = z.infer<typeof investigationProgressSchema>;

/** A manual investigation request accepted from the admin API. */
export const investigationRequestSchema = z
  .object({
    requestId: z.string().min(1),
    alertId: z.string().min(1),
    alertType: alertTypeSchema,
    symbol: symbolSchema,
    requestedBy: z.string().min(1),
    requestedAt: isoTimestampSchema,
    trigger: z.literal('manual'),
    source: sourceSchema,
  })
  .strict();

export type InvestigationRequest = z.infer<typeof investigationRequestSchema>;

/** Per-call LLM accounting used by the daily cost cap. */
export const llmUsageSchema = z
  .object({
    callId: z.string().min(1),
    investigationId: z.string().min(1),
    node: z.string().min(1),
    provider: z.string().min(1),
    model: z.string().min(1),
    inputTokens: z.number().int().nonnegative(),
    outputTokens: z.number().int().nonnegative(),
    costUsd: nonNegativeNumberSchema,
    latencyMs: nonNegativeNumberSchema,
    createdAt: isoTimestampSchema,
  })
  .strict();

export type LlmUsage = z.infer<typeof llmUsageSchema>;
