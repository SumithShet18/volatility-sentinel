import { z } from 'zod';
import { isoTimestampSchema, symbolSchema } from '@volsentry/schemas';
import { defineTool } from './types.js';
import { mean, rankPercentile, round, toIso } from './stats.js';

const inputSchema = z
  .object({
    symbol: symbolSchema.optional(),
    windowMinutes: z.number().int().min(15).max(10_080).optional(),
  })
  .strict();

const outputSchema = z
  .object({
    symbol: symbolSchema,
    asOf: isoTimestampSchema,
    windowMinutes: z.number().int().positive(),
    current: z
      .object({
        ts: isoTimestampSchema,
        quoteVolume: z.number().nonnegative(),
      })
      .strict()
      .nullable(),
    baselineMeanQuoteVolume: z.number().nonnegative().nullable(),
    ratio: z.number().nonnegative().nullable(),
    percentile: z.number().min(0).max(100).nullable(),
    samples: z.number().int().nonnegative(),
  })
  .strict();

interface VolumeRow {
  ts: Date | string;
  quote_volume: number;
}

const MINUTE_MS = 60_000;

export const getVolumeSurgeTool = defineTool({
  name: 'get_volume_surge',
  description:
    'Compares the most recent minute of quote volume at the alert time with the trailing window, returning the ratio and the percentile of the current minute.',
  inputSchema,
  outputSchema,
  async run(input, ctx) {
    const symbol = input.symbol ?? ctx.alert.symbol;
    const windowMinutes = input.windowMinutes ?? ctx.config.agents.tools.defaults.volWindowMinutes;
    const asOf = new Date(ctx.alert.ts);
    const from = new Date(asOf.getTime() - windowMinutes * MINUTE_MS);

    const result = await ctx.db.query<VolumeRow>(
      `SELECT ts, quote_volume
         FROM candles
        WHERE symbol = $1 AND ts > $2 AND ts <= $3
        ORDER BY ts ASC`,
      [symbol, from.toISOString(), asOf.toISOString()],
    );

    const rows = result.rows
      .map((row) => ({
        at: Date.parse(toIso(row.ts)),
        quoteVolume: row.quote_volume,
      }))
      .filter((row) => row.at <= asOf.getTime());
    const last = rows[rows.length - 1];
    const current =
      last && asOf.getTime() - last.at <= 2 * MINUTE_MS
        ? { ts: new Date(last.at).toISOString(), quoteVolume: last.quoteVolume }
        : null;
    const baseline = (current ? rows.slice(0, -1) : rows).map((row) => row.quoteVolume);
    const baselineMean = baseline.length > 0 ? mean(baseline) : null;
    const ratio =
      current && baselineMean !== null && baselineMean > 0
        ? round(current.quoteVolume / baselineMean, 6)
        : null;

    return {
      symbol,
      asOf: asOf.toISOString(),
      windowMinutes,
      current,
      baselineMeanQuoteVolume: baselineMean === null ? null : round(baselineMean, 6),
      ratio,
      percentile: current ? rankPercentile(baseline, current.quoteVolume) : null,
      samples: rows.length,
    };
  },
});
