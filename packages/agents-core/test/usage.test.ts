import { describe, expect, it } from 'vitest';
import {
  BudgetExceededError,
  InvestigationBudget,
  PostgresUsageStore,
  computeCostUsd,
  utcDay,
  type Queryable,
  type UsageRecord,
} from '../src/index.js';

const pricing = { inputPerMillionUsd: 0.3, outputPerMillionUsd: 2.5 };

describe('cost accounting', () => {
  it('prices input and output tokens per million and rounds to 8 decimals', () => {
    expect(computeCostUsd({ inputTokens: 1_000_000, outputTokens: 1_000_000 }, pricing)).toBe(2.8);
    expect(computeCostUsd({ inputTokens: 0, outputTokens: 0 }, pricing)).toBe(0);
    expect(computeCostUsd({ inputTokens: 1, outputTokens: 0 }, pricing)).toBe(0.0000003);
    expect(computeCostUsd({ inputTokens: 0, outputTokens: 1 }, pricing)).toBe(0.0000025);
    expect(computeCostUsd({ inputTokens: 1_000, outputTokens: 500 }, pricing)).toBe(0.00155);
  });

  it('formats the UTC day used by the daily ledger', () => {
    expect(utcDay(new Date('2026-12-07T23:59:59.999Z'))).toBe('2026-12-07');
  });
});

describe('investigation budget', () => {
  it('counts calls when they start and rejects the first over-budget call', () => {
    const budget = new InvestigationBudget({
      maxLlmCalls: 2,
      maxTokens: 1000,
      totalTimeoutMs: 60_000,
    });
    budget.beginCall(100);
    budget.beginCall(100);
    expect(() => budget.beginCall(100)).toThrowError(BudgetExceededError);
    try {
      budget.beginCall(100);
    } catch (error) {
      expect((error as BudgetExceededError).scope).toBe('calls');
    }
    expect(budget.calls).toBe(2);
  });

  it('rejects a call that would exceed the token budget', () => {
    const budget = new InvestigationBudget({
      maxLlmCalls: 10,
      maxTokens: 100,
      totalTimeoutMs: 60_000,
    });
    budget.beginCall(60);
    budget.recordUsage({ inputTokens: 40, outputTokens: 20 });
    expect(() => budget.beginCall(50)).toThrowError(/token budget/);
    expect(budget.tokens).toBe(60);
  });

  it('rejects a call after the wall-clock deadline', () => {
    let now = 0;
    const budget = new InvestigationBudget(
      { maxLlmCalls: 10, maxTokens: 1000, totalTimeoutMs: 100 },
      () => now,
    );
    now = 101;
    try {
      budget.beginCall(10);
      throw new Error('expected a budget error');
    } catch (error) {
      expect((error as BudgetExceededError).scope).toBe('time');
    }
    expect(budget.remainingTimeMs()).toBe(0);
  });
});

describe('postgres usage ledger', () => {
  it('reserves atomically only while the cap is respected', async () => {
    const statements: Array<{ text: string; values?: unknown[] }> = [];
    const db: Queryable = {
      async query<T extends Record<string, unknown>>(text: string, values?: unknown[]) {
        statements.push({ text, values });
        return {
          rows: (text.includes('RETURNING') ? [{ cost_usd: '1.25' }] : []) as unknown as T[],
        };
      },
    };
    const store = new PostgresUsageStore(db, () => new Date('2026-12-07T12:00:00Z'));

    await expect(store.reserve(0.05, 5)).resolves.toBe(true);
    expect(statements[0]?.text).toContain('ON CONFLICT (day) DO UPDATE');
    expect(statements[0]?.values).toEqual(['2026-12-07', 0.05, 5]);
  });

  it('returns false when the atomic upsert does not return a row', async () => {
    const db: Queryable = {
      async query<T extends Record<string, unknown>>() {
        return { rows: [] as T[] };
      },
    };
    const store = new PostgresUsageStore(db);
    await expect(store.reserve(5, 5)).resolves.toBe(false);
  });

  it('settles the usage row and the reservation in one atomic statement', async () => {
    const statements: Array<{ text: string; values?: unknown[] }> = [];
    const db: Queryable = {
      async query<T extends Record<string, unknown>>(text: string, values?: unknown[]) {
        statements.push({ text, values });
        return { rows: [] as T[] };
      },
    };
    const store = new PostgresUsageStore(db);
    const record: UsageRecord = {
      callId: 'call-1',
      investigationId: 'inv-1',
      node: 'anomaly_investigator',
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      inputTokens: 1000,
      outputTokens: 500,
      costUsd: 0.00155,
      latencyMs: 300,
      createdAt: '2026-12-07T12:00:00.000Z',
    };

    await store.commit(0.05, record);
    expect(statements).toHaveLength(1);
    expect(statements[0]?.text).toContain('INSERT INTO llm_usage');
    expect(statements[0]?.text).toContain('ON CONFLICT (call_id) DO NOTHING');
    expect(statements[0]?.text).toContain(
      'GREATEST(0, cost_usd - $2::numeric + (SELECT cost_usd FROM ins))',
    );
    expect(statements[0]?.values).toEqual([
      '2026-12-07',
      0.05,
      'call-1',
      'inv-1',
      'anomaly_investigator',
      'gemini',
      'gemini-2.5-flash',
      1000,
      500,
      0.00155,
      300,
      '2026-12-07T12:00:00.000Z',
    ]);
  });

  it('releases a failed reservation without going negative', async () => {
    const statements: string[] = [];
    const db: Queryable = {
      async query<T extends Record<string, unknown>>(text: string) {
        statements.push(text);
        return { rows: [] as T[] };
      },
    };
    await new PostgresUsageStore(db).release(0.05);
    expect(statements[0]).toContain('GREATEST(0, cost_usd - $2::numeric)');
  });
});
