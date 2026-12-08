import { z } from 'zod';
import { isoTimestampSchema, symbolSchema } from '@volsentry/schemas';
import { defineTool } from './types.js';
import { round, toIso } from './stats.js';

const HORIZONS = [5, 15, 60, 240, 1440] as const;

const inputSchema = z
  .object({
    symbol: symbolSchema.optional(),
    horizons: z.array(z.number().int().min(1).max(10_080)).min(1).max(10).optional(),
  })
  .strict();

const horizonSchema = z
  .object({
    minutes: z.number().int().positive(),
    returnFraction: z.number().finite().nullable(),
    fromTs: isoTimestampSchema.nullable(),
    toTs: isoTimestampSchema.nullable(),
    fromClose: z.number().positive().nullable(),
    toClose: z.number().positive().nullable(),
  })
  .strict();

const outputSchema = z
  .object({
    symbol: symbolSchema,
    asOf: isoTimestampSchema,
    horizons: z.array(horizonSchema),
  })
  .strict();

interface CandleRow {
  ts: Date | string;
  close: number;
}

const MINUTE_MS = 60_000;
/** A close is usable if it is at most this far before the target instant. */
const TOLERANCE_MS = 90_000;

function closeAt(rows: readonly { at: number; close: number }[], target: number) {
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const row = rows[index]!;
    if (row.at > target) continue;
    if (target - row.at > TOLERANCE_MS) return null;
    return row;
  }
  return null;
}

export const getReturnsMultiHorizonTool = defineTool({
  name: 'get_returns_multi_horizon',
  description:
    'Computes the price return over 5 minutes, 15 minutes, 1 hour, 4 hours and 24 hours ending at the alert time, from stored 1-minute candles.',
  inputSchema,
  outputSchema,
  async run(input, ctx) {
    const symbol = input.symbol ?? ctx.alert.symbol;
    const horizons = [...(input.horizons ?? HORIZONS)].sort((a, b) => a - b);
    const asOf = new Date(ctx.alert.ts);
    const longest = Math.max(...horizons);
    const from = new Date(asOf.getTime() - longest * MINUTE_MS);

    const result = await ctx.db.query<CandleRow>(
      `SELECT ts, close
         FROM candles
        WHERE symbol = $1 AND ts >= $2 AND ts <= $3
        ORDER BY ts ASC`,
      [symbol, from.toISOString(), asOf.toISOString()],
    );
    const rows = result.rows
      .map((row) => ({ at: Date.parse(toIso(row.ts)), close: row.close }))
      .filter((row) => row.at <= asOf.getTime());
    const now = closeAt(rows, asOf.getTime());

    return {
      symbol,
      asOf: asOf.toISOString(),
      horizons: horizons.map((minutes) => {
        const start = closeAt(rows, asOf.getTime() - minutes * MINUTE_MS);
        const returnFraction =
          start && now && start.close > 0 ? round(now.close / start.close - 1, 10) : null;
        return {
          minutes,
          returnFraction,
          fromTs: start ? new Date(start.at).toISOString() : null,
          toTs: now ? new Date(now.at).toISOString() : null,
          fromClose: start?.close ?? null,
          toClose: now?.close ?? null,
        };
      }),
    };
  },
});
