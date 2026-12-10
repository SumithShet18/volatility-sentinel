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

/**
 * Every deterministic tool an agent may select. The list is shared with the
 * web app so the product never advertises a tool the graph does not bind.
 */
export const toolNames = [
  'get_alert_context',
  'get_detector_snapshot',
  'get_vol_stats',
  'get_baseline_distribution',
  'get_recent_alerts',
  'get_returns_multi_horizon',
  'get_volume_surge',
  'get_cross_asset_correlation',
  'find_similar_episodes',
  'recall_past_investigations',
  'grounded_news_search',
  'risk_score',
  'get_threshold_config',
] as const;

export type ToolName = (typeof toolNames)[number];

/** Which tools each agent may select, per section 7.2 of the specification. */
export const agentToolNames: Record<AgentId, ToolName[]> = {
  supervisor: ['get_alert_context', 'get_detector_snapshot', 'get_threshold_config'],
  anomaly_investigator: ['get_vol_stats', 'get_baseline_distribution', 'get_recent_alerts'],
  market_analyst: ['get_returns_multi_horizon', 'get_volume_surge', 'get_cross_asset_correlation'],
  historical_analogue: ['find_similar_episodes', 'recall_past_investigations'],
  news_intelligence: ['grounded_news_search'],
  risk_assessor: ['risk_score', 'get_threshold_config'],
  reporter: [],
  verifier: [],
};

/** Plain-language description of the team, shown on the How it works page. */
export const AGENT_ROSTER: ReadonlyArray<{
  id: AgentId;
  label: string;
  purpose: string;
  tools: readonly ToolName[];
}> = [
  {
    id: 'supervisor',
    label: 'Supervisor',
    purpose: 'Decides which specialists should look at an alert and writes the plan.',
    tools: agentToolNames.supervisor,
  },
  {
    id: 'anomaly_investigator',
    label: 'Anomaly investigator',
    purpose: 'Judges whether the move is a real break from the usual pattern or ordinary noise.',
    tools: agentToolNames.anomaly_investigator,
  },
  {
    id: 'market_analyst',
    label: 'Market analyst',
    purpose: 'Looks at price, volume and how the other assets are moving.',
    tools: agentToolNames.market_analyst,
  },
  {
    id: 'historical_analogue',
    label: 'History specialist',
    purpose: 'Finds similar past episodes and earlier investigations to compare against.',
    tools: agentToolNames.historical_analogue,
  },
  {
    id: 'news_intelligence',
    label: 'News specialist',
    purpose: 'Looks for dated news around the alert time that could explain the move.',
    tools: agentToolNames.news_intelligence,
  },
  {
    id: 'risk_assessor',
    label: 'Risk assessor',
    purpose:
      'Scores how serious the move is with fixed rules, then lets the model adjust it slightly.',
    tools: agentToolNames.risk_assessor,
  },
  {
    id: 'reporter',
    label: 'Reporter',
    purpose: 'Writes the final report from the accepted findings and the risk score.',
    tools: agentToolNames.reporter,
  },
  {
    id: 'verifier',
    label: 'Verifier',
    purpose: 'Checks the finished report for numbers that no tool produced.',
    tools: agentToolNames.verifier,
  },
];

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

/** The kinds of progress event an investigation can emit. */
export const investigationEventTypeSchema = z.enum([
  'plan_created',
  'node_started',
  'node_finished',
  'tool_called',
  'handoff',
  'route_decision',
  'verifier_result',
  'completed',
  'failed',
]);
export type InvestigationEventType = z.infer<typeof investigationEventTypeSchema>;

export const investigationStageSchema = z.enum([
  'planned',
  'specialist_started',
  'specialist_completed',
  'recheck',
  'risk_assessed',
  'reporting',
  'persisted',
  'completed',
  'degraded',
  'failed',
]);
export type InvestigationStage = z.infer<typeof investigationStageSchema>;

/**
 * One live progress event. The payload carries no secret and no raw prompt:
 * it is a short, human-readable summary of what the graph just did.
 *
 * `seq` orders the events of one investigation. `eventId` is the global
 * database identity and is what the SSE stream uses as its resume cursor.
 */
export const investigationEventSchema = z
  .object({
    investigationId: z.string().min(1),
    alertId: z.string().min(1),
    symbol: symbolSchema,
    seq: z.number().int().min(0),
    eventId: z.number().int().nonnegative(),
    type: investigationEventTypeSchema,
    stage: investigationStageSchema,
    node: z.string().min(1).nullable(),
    summary: z.string().min(1),
    payload: z.record(z.string(), z.unknown()),
    degraded: z.boolean(),
    ts: isoTimestampSchema,
  })
  .strict();

export type InvestigationEvent = z.infer<typeof investigationEventSchema>;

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
