import { BudgetExceededError } from './errors.js';

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface ModelPricing {
  inputPerMillionUsd: number;
  outputPerMillionUsd: number;
}

/** Cost in USD, rounded to the 8 decimals stored by `numeric(14, 8)`. */
export function computeCostUsd(usage: TokenUsage, pricing: ModelPricing): number {
  const raw =
    (usage.inputTokens / 1_000_000) * pricing.inputPerMillionUsd +
    (usage.outputTokens / 1_000_000) * pricing.outputPerMillionUsd;
  return Math.max(0, Math.round(raw * 100_000_000) / 100_000_000);
}

export interface UsageRecord {
  callId: string;
  investigationId: string;
  node: string;
  provider: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  latencyMs: number;
  createdAt: string;
}

/**
 * A ledger deliberately exposes reservation and settlement as separate steps:
 * a call reserves its configured worst case before the network request, then
 * settles to the measured cost. Failed calls release the reservation.
 */
export interface UsageStore {
  reserve(amountUsd: number, capUsd: number, now: Date): Promise<boolean>;
  release(reservedUsd: number, now: Date): Promise<void>;
  commit(reservedUsd: number, record: UsageRecord): Promise<void>;
}

export interface Queryable {
  query<T = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<{ rows: T[] }>;
}

export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export class PostgresUsageStore implements UsageStore {
  constructor(
    private readonly db: Queryable,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async reserve(amountUsd: number, capUsd: number, now = this.clock()): Promise<boolean> {
    const result = await this.db.query<{ cost_usd: string }>(
      `INSERT INTO daily_llm_cost (day, cost_usd)
       SELECT $1::date, $2::numeric
       WHERE $2::numeric <= $3::numeric
       ON CONFLICT (day) DO UPDATE
         SET cost_usd = daily_llm_cost.cost_usd + EXCLUDED.cost_usd
         WHERE daily_llm_cost.cost_usd + EXCLUDED.cost_usd <= $3::numeric
       RETURNING cost_usd`,
      [utcDay(now), amountUsd, capUsd],
    );
    return result.rows.length > 0;
  }

  async release(reservedUsd: number, now = this.clock()): Promise<void> {
    await this.db.query(
      `UPDATE daily_llm_cost
       SET cost_usd = GREATEST(0, cost_usd - $2::numeric)
       WHERE day = $1::date`,
      [utcDay(now), reservedUsd],
    );
  }

  async commit(reservedUsd: number, record: UsageRecord): Promise<void> {
    // One statement: the usage row and the ledger settlement succeed or fail
    // together, and a retried call id cannot settle the same reservation twice.
    await this.db.query(
      `WITH ins AS (
         INSERT INTO llm_usage (
           call_id, investigation_id, node, provider, model,
           input_tokens, output_tokens, cost_usd, latency_ms, created_at
         ) VALUES ($3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (call_id) DO NOTHING
         RETURNING cost_usd
       )
       UPDATE daily_llm_cost
       SET cost_usd = GREATEST(0, cost_usd - $2::numeric + (SELECT cost_usd FROM ins))
       WHERE day = $1::date AND EXISTS (SELECT 1 FROM ins)`,
      [
        utcDay(new Date(record.createdAt)),
        reservedUsd,
        record.callId,
        record.investigationId,
        record.node,
        record.provider,
        record.model,
        record.inputTokens,
        record.outputTokens,
        record.costUsd,
        record.latencyMs,
        record.createdAt,
      ],
    );
  }
}

export interface BudgetLimits {
  maxLlmCalls: number;
  maxTokens: number;
  totalTimeoutMs: number;
}

/**
 * Per-investigation budget. Calls are counted when they start, so parallel
 * specialists cannot exceed the call cap between two successful returns.
 */
export class InvestigationBudget {
  private callCount = 0;
  private tokenCount = 0;
  readonly deadline: number;

  constructor(
    private readonly limits: BudgetLimits,
    private readonly clock: () => number = Date.now,
  ) {
    this.deadline = this.clock() + limits.totalTimeoutMs;
  }

  beginCall(maxOutputTokens: number): void {
    if (this.callCount + 1 > this.limits.maxLlmCalls) {
      throw new BudgetExceededError(
        'calls',
        `Investigation exceeded its ${this.limits.maxLlmCalls} LLM call budget`,
      );
    }
    if (this.tokenCount + maxOutputTokens > this.limits.maxTokens) {
      throw new BudgetExceededError(
        'tokens',
        `Investigation would exceed its ${this.limits.maxTokens} token budget`,
      );
    }
    if (this.remainingTimeMs() <= 0) {
      throw new BudgetExceededError(
        'time',
        `Investigation exceeded its ${this.limits.totalTimeoutMs}ms wall-clock budget`,
      );
    }
    this.callCount += 1;
  }

  recordUsage(usage: TokenUsage): void {
    this.tokenCount += usage.inputTokens + usage.outputTokens;
  }

  remainingTimeMs(): number {
    return Math.max(0, this.deadline - this.clock());
  }

  get calls(): number {
    return this.callCount;
  }

  get tokens(): number {
    return this.tokenCount;
  }
}
