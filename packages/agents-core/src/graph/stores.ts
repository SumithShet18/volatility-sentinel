import type { AgentPlan, AgentTrace, Handoff } from '@volsentry/schemas';
import type { Queryable } from '../usage.js';
import type { HandoffStore, PlanStore, TraceStore } from './types.js';

export class MemoryPlanStore implements PlanStore {
  readonly plans: AgentPlan[] = [];

  async save(plan: AgentPlan): Promise<void> {
    if (!this.plans.some((existing) => existing.planId === plan.planId)) {
      this.plans.push(plan);
    }
  }
}

export class MemoryTraceStore implements TraceStore {
  readonly traces: AgentTrace[] = [];

  async save(trace: AgentTrace): Promise<void> {
    if (!this.traces.some((existing) => existing.traceId === trace.traceId)) {
      this.traces.push(trace);
    }
  }
}

export class MemoryHandoffStore implements HandoffStore {
  readonly handoffs: Handoff[] = [];

  async save(handoff: Handoff): Promise<void> {
    if (!this.handoffs.some((existing) => existing.handoffId === handoff.handoffId)) {
      this.handoffs.push(handoff);
    }
  }
}

/** Writes the Supervisor plan; `(investigation_id, revision)` stays unique. */
export class PostgresPlanStore implements PlanStore {
  constructor(private readonly db: Queryable) {}

  async save(plan: AgentPlan): Promise<void> {
    // The table has two unique keys: `plan_id` and `(investigation_id,
    // revision)`. A redelivered alert replans the same investigation with a
    // fresh `plan_id`, so the conflict target has to cover both. Without
    // this the second attempt fails with a duplicate-key error.
    await this.db.query(
      `INSERT INTO agent_plans
         (plan_id, investigation_id, created_at, revision, selected_by,
          goals, specialists, rationale, policy_version)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9)
       ON CONFLICT DO NOTHING`,
      [
        plan.planId,
        plan.investigationId,
        plan.createdAt,
        plan.revision,
        plan.selectedBy,
        JSON.stringify(plan.goals),
        JSON.stringify(plan.specialists),
        plan.rationale,
        plan.policyVersion,
      ],
    );
  }
}

/** Writes the detailed trace built from the model's own step results. */
export class PostgresTraceStore implements TraceStore {
  constructor(private readonly db: Queryable) {}

  async save(trace: AgentTrace): Promise<void> {
    await this.db.query(
      `INSERT INTO agent_traces
         (trace_id, investigation_id, agent, node, started_at, duration_ms, status,
          tool_calls, llm_calls, input_tokens, output_tokens, cost_usd, degraded,
          provider, model, error)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13, $14, $15, $16)
       ON CONFLICT (trace_id) DO NOTHING`,
      [
        trace.traceId,
        trace.investigationId,
        trace.agent,
        trace.node,
        trace.startedAt,
        Math.round(trace.durationMs),
        trace.status,
        JSON.stringify(trace.toolCalls),
        trace.llmCalls,
        trace.inputTokens,
        trace.outputTokens,
        trace.costUsd,
        trace.degraded,
        trace.provider ?? null,
        trace.model ?? null,
        trace.error ?? null,
      ],
    );
  }
}

export class PostgresHandoffStore implements HandoffStore {
  constructor(private readonly db: Queryable) {}

  async save(handoff: Handoff): Promise<void> {
    await this.db.query(
      `INSERT INTO handoffs
         (handoff_id, investigation_id, from_agent, to_agent, reason, depth, status, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (handoff_id) DO NOTHING`,
      [
        handoff.handoffId,
        handoff.investigationId,
        handoff.fromAgent,
        handoff.toAgent,
        handoff.reason,
        handoff.depth,
        handoff.status,
        handoff.createdAt,
      ],
    );
  }
}
