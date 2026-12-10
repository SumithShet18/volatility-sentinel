import { z } from 'zod';
import {
  investigationReportSchema,
  isoTimestampSchema,
  riskLevelSchema,
  symbolSchema,
  tierSchema,
} from '@volsentry/schemas';
import { defineTool } from './types.js';
import { toIso } from './stats.js';

const inputSchema = z
  .object({
    symbol: symbolSchema.optional(),
    /** Regime/tier the prior investigation was triggered in. */
    regime: tierSchema.optional(),
    /** Only reports created inside this many hours before the alert. */
    windowHours: z
      .number()
      .int()
      .min(1)
      .max(24 * 365)
      .optional(),
    limit: z.number().int().min(1).max(20).optional(),
  })
  .strict();

const outcomeSchema = z
  .object({
    maxTier: tierSchema,
    episodeStartedAt: isoTimestampSchema,
    endedAt: isoTimestampSchema,
    durationMinutes: z.number().nonnegative(),
    /** The episode reached a higher tier than the one it was investigated in. */
    escalated: z.boolean(),
    /** The episode closed without escalating. */
    subsided: z.boolean(),
  })
  .strict();

const matchSchema = z
  .object({
    investigationId: z.string().min(1),
    alertId: z.string().min(1),
    riskLevel: riskLevelSchema,
    riskScore: z.number().int().min(0).max(100),
    regime: tierSchema.nullable(),
    headline: z.string().min(1),
    executiveSummary: z.string().min(1).nullable(),
    outcome: outcomeSchema.nullable(),
    degradedFlags: z.array(z.string().min(1)),
    createdAt: isoTimestampSchema,
    insertedAt: isoTimestampSchema,
  })
  .strict();

const outputSchema = z
  .object({
    symbol: symbolSchema,
    asOf: isoTimestampSchema,
    regime: tierSchema.nullable(),
    windowStart: isoTimestampSchema,
    windowHours: z.number().int().positive(),
    limit: z.number().int().positive(),
    matches: z.array(matchSchema),
    count: z.number().int().nonnegative(),
  })
  .strict();

interface InvestigationRow {
  investigation_id: string;
  alert_id: string;
  symbol: z.infer<typeof symbolSchema>;
  created_at: Date | string;
  inserted_at: Date | string;
  risk_level: z.infer<typeof riskLevelSchema>;
  risk_score: number;
  headline: string;
  report: unknown;
  regime: z.infer<typeof tierSchema> | null;
  episode_tier: z.infer<typeof tierSchema>;
  episode_max_tier: z.infer<typeof tierSchema>;
  episode_started_at: Date | string;
  episode_closed_at: Date | string;
}

const TIER_RANK: Record<z.infer<typeof tierSchema>, number> = {
  Normal: 0,
  Elevated: 1,
  High: 2,
};

function minutesBetween(start: string, end: string): number {
  return Math.max(0, (Date.parse(end) - Date.parse(start)) / 60_000);
}

/**
 * Recalls already-persisted investigations for the same symbol and volatility
 * regime. A report is only visible when the investigation and the episode it
 * explains were both complete before the alert, so a replay can never read a
 * report produced after the alert it is investigating. Each row carries the
 * episode's later outcome: whether it escalated and whether it closed.
 */
export const recallPastInvestigationsTool = defineTool({
  name: 'recall_past_investigations',
  description:
    'Lists prior investigations for the symbol, optionally filtered by regime and a lookback window, that were fully closed before the alert time. Returns risk level, headline, executive summary and the later outcome of the investigated episode (max tier, duration, did it escalate or subside). An investigation created, persisted or closed after the alert is never visible.',
  inputSchema,
  outputSchema,
  async run(input, ctx) {
    const symbol = input.symbol ?? ctx.alert.symbol;
    const limit = input.limit ?? 5;
    const regime = input.regime ?? null;
    const windowHours = input.windowHours ?? ctx.config.agents.tools.defaults.recallWindowHours;
    const asOf = ctx.alert.ts;
    const asOfMs = Date.parse(asOf);
    const windowStart = new Date(asOfMs - windowHours * 3_600_000).toISOString();

    const result = await ctx.db.query<InvestigationRow>(
      `SELECT i.investigation_id, i.alert_id, i.symbol, i.created_at, i.inserted_at,
              i.risk_level, i.risk_score, i.headline, i.report,
              trig.tier AS regime,
              e.tier AS episode_tier,
              e.max_tier AS episode_max_tier,
              e.started_at AS episode_started_at,
              e.closed_at AS episode_closed_at
         FROM investigations i
         JOIN episodes e ON e.alert_id = i.alert_id
         LEFT JOIN LATERAL (
           SELECT a.tier
             FROM alerts a
            WHERE a.alert_id = i.alert_id AND a.ts <= i.created_at
            ORDER BY a.ts DESC
            LIMIT 1
         ) trig ON TRUE
        WHERE i.symbol = $1
          AND i.created_at < $2
          AND i.inserted_at < $2
          AND e.closed_at IS NOT NULL
          AND e.closed_at < $2
          AND i.created_at >= $3
          AND ($4::text IS NULL OR trig.tier = $4)
        ORDER BY i.inserted_at DESC
        LIMIT $5`,
      [symbol, asOf, windowStart, regime, limit],
    );

    const windowStartMs = Date.parse(windowStart);
    const matches = result.rows
      .filter((row) => {
        const created = Date.parse(toIso(row.created_at));
        const inserted = Date.parse(toIso(row.inserted_at));
        const closed = Date.parse(toIso(row.episode_closed_at));
        if (created >= asOfMs || inserted >= asOfMs || closed >= asOfMs) return false;
        if (created < windowStartMs) return false;
        if (regime !== null && (row.regime ?? row.episode_tier) !== regime) return false;
        return true;
      })
      .map((row) => {
        const report = investigationReportSchema.safeParse(row.report);
        const tier = row.regime ?? row.episode_tier;
        const startedAt = toIso(row.episode_started_at);
        const endedAt = toIso(row.episode_closed_at);
        const escalated = TIER_RANK[row.episode_max_tier] > TIER_RANK[tier];
        return {
          investigationId: row.investigation_id,
          alertId: row.alert_id,
          riskLevel: row.risk_level,
          riskScore: row.risk_score,
          regime: row.regime,
          headline: row.headline,
          executiveSummary: report.success ? report.data.executiveSummary : null,
          outcome: {
            maxTier: row.episode_max_tier,
            episodeStartedAt: startedAt,
            endedAt,
            durationMinutes: minutesBetween(startedAt, endedAt),
            escalated,
            subsided: !escalated,
          },
          degradedFlags: report.success ? report.data.degradedFlags : [],
          createdAt: toIso(row.created_at),
          insertedAt: toIso(row.inserted_at),
        };
      });

    return {
      symbol,
      asOf,
      regime,
      windowStart,
      windowHours,
      limit,
      matches,
      count: matches.length,
    };
  },
});
