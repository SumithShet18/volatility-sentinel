import { z } from 'zod';
import { isoTimestampSchema, symbolSchema } from '@volsentry/schemas';
import { defineTool } from './types.js';
import { mean, percentile, round, sampleStd, toIso } from './stats.js';

const inputSchema = z
  .object({
    symbol: symbolSchema.optional(),
    windowMinutes: z.number().int().min(15).max(10_080).optional(),
  })
  .strict();

const outputSchema = z
  .object({
    symbol: symbolSchema,
    from: isoTimestampSchema,
    to: isoTimestampSchema,
    windowMinutes: z.number().int().positive(),
    samples: z.number().int().nonnegative(),
    missingMinutes: z.number().int().nonnegative(),
    mean: z.number().nonnegative().nullable(),
    std: z.number().nonnegative().nullable(),
    min: z.number().nonnegative().nullable(),
    max: z.number().nonnegative().nullable(),
    p50: z.number().nonnegative().nullable(),
    p90: z.number().nonnegative().nullable(),
    p95: z.number().nonnegative().nullable(),
    p99: z.number().nonnegative().nullable(),
    current: z
      .object({
        ts: isoTimestampSchema,
        vol15m: z.number().nonnegative(),
        z: z.number().finite().nullable(),
        percentile: z.number().min(0).max(100).nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();

interface StatsRow {
  ts: Date | string;
  vol_15m: number;
  z: number | null;
  percentile: number | null;
}

export const getVolStatsTool = defineTool({
  name: 'get_vol_stats',
  description:
    'Summarises the 15-minute realized volatility over a trailing window: count, mean, standard deviation, min, max, quantiles and the current z-score.',
  inputSchema,
  outputSchema,
  async run(input, ctx) {
    const symbol = input.symbol ?? ctx.alert.symbol;
    const windowMinutes = input.windowMinutes ?? ctx.config.agents.tools.defaults.volWindowMinutes;
    const to = new Date(ctx.alert.ts);
    const from = new Date(to.getTime() - windowMinutes * 60_000);

    const result = await ctx.db.query<StatsRow>(
      `SELECT ts, vol_15m, z, percentile
         FROM volatility
        WHERE symbol = $1 AND ts > $2 AND ts <= $3 AND vol_15m IS NOT NULL
        ORDER BY ts ASC`,
      [symbol, from.toISOString(), to.toISOString()],
    );

    const rows = result.rows.filter(
      (row) => Date.parse(toIso(row.ts)) <= Date.parse(to.toISOString()),
    );
    const values = rows.map((row) => row.vol_15m);
    const last = rows[rows.length - 1];

    return {
      symbol,
      from: from.toISOString(),
      to: to.toISOString(),
      windowMinutes,
      samples: values.length,
      missingMinutes: Math.max(0, windowMinutes - values.length),
      mean: values.length > 0 ? round(mean(values), 10) : null,
      std: values.length > 1 ? round(sampleStd(values) ?? 0, 10) : null,
      min: values.length > 0 ? Math.min(...values) : null,
      max: values.length > 0 ? Math.max(...values) : null,
      p50: nullableRound(percentile(values, 50)),
      p90: nullableRound(percentile(values, 90)),
      p95: nullableRound(percentile(values, 95)),
      p99: nullableRound(percentile(values, 99)),
      current: last
        ? {
            ts: toIso(last.ts),
            vol15m: last.vol_15m,
            z: last.z,
            percentile: last.percentile,
          }
        : null,
    };
  },
});

function nullableRound(value: number | null): number | null {
  return value === null ? null : round(value, 10);
}
