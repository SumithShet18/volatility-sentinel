import { z } from 'zod';
import {
  investigationReportSchema,
  isoTimestampSchema,
  riskLevelSchema,
  symbolSchema,
} from '@volsentry/schemas';
import { defineTool } from './types.js';
import { toIso } from './stats.js';

const inputSchema = z
  .object({
    symbol: symbolSchema.optional(),
    limit: z.number().int().min(1).max(20).optional(),
  })
  .strict();

const matchSchema = z
  .object({
    investigationId: z.string().min(1),
    alertId: z.string().min(1),
    riskLevel: riskLevelSchema,
    riskScore: z.number().int().min(0).max(100),
    headline: z.string().min(1),
    executiveSummary: z.string().min(1).nullable(),
    degradedFlags: z.array(z.string().min(1)),
    createdAt: isoTimestampSchema,
    insertedAt: isoTimestampSchema,
  })
  .strict();

const outputSchema = z
  .object({
    symbol: symbolSchema,
    asOf: isoTimestampSchema,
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
}

/**
 * Recalls already-persisted investigations for the same symbol. Both the
 * investigation start and its persist time must precede the alert, so a replay
 * can never see a report produced after the alert it is explaining.
 */
export const recallPastInvestigationsTool = defineTool({
  name: 'recall_past_investigations',
  description:
    'Lists investigations for the symbol that were fully stored before the alert time, with their risk level, headline and executive summary. Returns only the past: an investigation created or persisted after the alert is never visible.',
  inputSchema,
  outputSchema,
  async run(input, ctx) {
    const symbol = input.symbol ?? ctx.alert.symbol;
    const limit = input.limit ?? 5;
    const asOf = ctx.alert.ts;

    const result = await ctx.db.query<InvestigationRow>(
      `SELECT investigation_id, alert_id, symbol, created_at, inserted_at,
              risk_level, risk_score, headline, report
         FROM investigations
        WHERE symbol = $1 AND created_at < $2 AND inserted_at < $2
        ORDER BY inserted_at DESC
        LIMIT $3`,
      [symbol, asOf, limit],
    );

    const asOfMs = Date.parse(asOf);
    const matches = result.rows
      .filter(
        (row) =>
          Date.parse(toIso(row.created_at)) < asOfMs && Date.parse(toIso(row.inserted_at)) < asOfMs,
      )
      .map((row) => {
        const report = investigationReportSchema.safeParse(row.report);
        return {
          investigationId: row.investigation_id,
          alertId: row.alert_id,
          riskLevel: row.risk_level,
          riskScore: row.risk_score,
          headline: row.headline,
          executiveSummary: report.success ? report.data.executiveSummary : null,
          degradedFlags: report.success ? report.data.degradedFlags : [],
          createdAt: toIso(row.created_at),
          insertedAt: toIso(row.inserted_at),
        };
      });

    return { symbol, asOf, limit, matches, count: matches.length };
  },
});
