import { z } from 'zod';
import { isoTimestampSchema, symbolSchema } from '@volsentry/schemas';
import { defineTool } from './types.js';
import { mean, round, sampleStd, toIso } from './stats.js';

const inputSchema = z.object({ symbol: symbolSchema.optional() }).strict();

const outputSchema = z
  .object({
    symbol: symbolSchema,
    from: isoTimestampSchema,
    to: isoTimestampSchema,
    gridMinutes: z.number().int().positive(),
    points: z
      .array(
        z
          .object({
            ts: isoTimestampSchema,
            vol15m: z.number().nonnegative(),
          })
          .strict(),
      )
      .max(500),
    count: z.number().int().nonnegative(),
    mean: z.number().nonnegative().nullable(),
    std: z.number().nonnegative().nullable(),
  })
  .strict();

interface BaselineRow {
  ts: Date | string;
  open_time: number | string;
  vol_15m: number;
}

const MINUTE_MS = 60_000;

export const getBaselineDistributionTool = defineTool({
  name: 'get_baseline_distribution',
  description:
    'Returns the non-overlapping 15-minute volatility samples the detector used as its 24-hour baseline, so an analyst can see what "normal" looked like.',
  inputSchema,
  outputSchema,
  async run(input, ctx) {
    const symbol = input.symbol ?? ctx.alert.symbol;
    const detector = ctx.config.detector;
    const to = new Date(ctx.alert.episodeStart);
    const from = new Date(to.getTime() - detector.baselineWindowMinutes * MINUTE_MS);
    const gridMs = detector.baselineGridMinutes * MINUTE_MS;

    const result = await ctx.db.query<BaselineRow>(
      `SELECT ts, open_time, vol_15m
         FROM volatility
        WHERE symbol = $1 AND ts > $2 AND ts <= $3 AND vol_15m IS NOT NULL
        ORDER BY ts ASC`,
      [symbol, from.toISOString(), to.toISOString()],
    );

    const points = result.rows
      .filter((row) => Date.parse(toIso(row.ts)) <= Date.parse(to.toISOString()))
      .filter((row) => Number(row.open_time) % gridMs === 0)
      .slice(-detector.baselinePoints)
      .map((row) => ({ ts: toIso(row.ts), vol15m: row.vol_15m }));
    const values = points.map((point) => point.vol15m);

    return {
      symbol,
      from: from.toISOString(),
      to: to.toISOString(),
      gridMinutes: detector.baselineGridMinutes,
      points,
      count: points.length,
      mean: values.length > 0 ? round(mean(values), 10) : null,
      std: values.length > 1 ? round(sampleStd(values) ?? 0, 10) : null,
    };
  },
});
