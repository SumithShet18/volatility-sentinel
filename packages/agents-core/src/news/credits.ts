import type { Queryable } from '../usage.js';
import { utcDay } from '../usage.js';

export interface NewsCreditLedger {
  /** Atomically reserve credits; false when the daily cap would be exceeded. */
  reserve(credits: number, cap: number, now?: Date): Promise<boolean>;
  /** Return a reservation after a failed provider call. */
  release(credits: number, now?: Date): Promise<void>;
}

/**
 * Daily news-credit ledger. It mirrors the LLM cost ledger: a single atomic
 * upsert makes concurrent investigations unable to overspend the cap.
 */
export class PostgresNewsCreditLedger implements NewsCreditLedger {
  constructor(private readonly db: Queryable) {}

  async reserve(credits: number, cap: number, now = new Date()): Promise<boolean> {
    const result = await this.db.query<{ credits: number }>(
      `INSERT INTO news_credit_usage (day, credits)
       SELECT $1::date, $2::integer
       WHERE $2::integer <= $3::integer
       ON CONFLICT (day) DO UPDATE
         SET credits = news_credit_usage.credits + EXCLUDED.credits
         WHERE news_credit_usage.credits + EXCLUDED.credits <= $3::integer
       RETURNING credits`,
      [utcDay(now), credits, cap],
    );
    return result.rows.length > 0;
  }

  async release(credits: number, now = new Date()): Promise<void> {
    await this.db.query(
      `UPDATE news_credit_usage
       SET credits = GREATEST(0, credits - $2::integer)
       WHERE day = $1::date`,
      [utcDay(now), credits],
    );
  }
}

export class InMemoryNewsCreditLedger implements NewsCreditLedger {
  private readonly used = new Map<string, number>();

  async reserve(credits: number, cap: number, now = new Date()): Promise<boolean> {
    const day = utcDay(now);
    const current = this.used.get(day) ?? 0;
    if (current + credits > cap) return false;
    this.used.set(day, current + credits);
    return true;
  }

  async release(credits: number, now = new Date()): Promise<void> {
    const day = utcDay(now);
    this.used.set(day, Math.max(0, (this.used.get(day) ?? 0) - credits));
  }

  creditsUsed(now = new Date()): number {
    return this.used.get(utcDay(now)) ?? 0;
  }
}
