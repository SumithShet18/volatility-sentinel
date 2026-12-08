import { z } from 'zod';
import { isoTimestampSchema, sourceSchema, symbolSchema, tierSchema } from '@volsentry/schemas';
import { defineTool } from './types.js';
import { minutesBetween, toIso } from './stats.js';

const inputSchema = z
  .object({
    symbol: symbolSchema.optional(),
    /** Overrides the anchor time only for tests; the graph never sets it. */
    at: isoTimestampSchema.optional(),
  })
  .strict();

const outputSchema = z.discriminatedUnion('available', [
  z
    .object({
      available: z.literal(false),
      symbol: symbolSchema,
      asOf: isoTimestampSchema,
      reason: z.string().min(1),
    })
    .strict(),
  z
    .object({
      available: z.literal(true),
      symbol: symbolSchema,
      asOf: isoTimestampSchema,
      rowTs: isoTimestampSchema,
      ageMinutes: z.number().nonnegative(),
      close: z.number().positive(),
      vol5m: z.number().nonnegative().nullable(),
      vol15m: z.number().nonnegative().nullable(),
      vol1h: z.number().nonnegative().nullable(),
      vol24h: z.number().nonnegative().nullable(),
      ewma: z.number().nonnegative().nullable(),
      parkinson: z.number().nonnegative().nullable(),
      volumeRatio: z.number().nonnegative().nullable(),
      baselineMean: z.number().nonnegative().nullable(),
      baselineStd: z.number().nonnegative().nullable(),
      z: z.number().finite().nullable(),
      percentile: z.number().min(0).max(100).nullable(),
      tier: tierSchema,
      inEpisode: z.boolean(),
      warmingUp: z.boolean(),
      gapMinutes: z.number().int().nonnegative(),
      configVersion: z.string().min(1),
      source: sourceSchema,
    })
    .strict(),
]);

interface SnapshotRow {
  symbol: z.infer<typeof symbolSchema>;
  ts: Date | string;
  close: number;
  vol_5m: number | null;
  vol_15m: number | null;
  vol_1h: number | null;
  vol_24h: number | null;
  ewma: number | null;
  parkinson: number | null;
  volume_ratio: number | null;
  baseline_mean: number | null;
  baseline_std: number | null;
  z: number | null;
  percentile: number | null;
  tier: z.infer<typeof tierSchema>;
  in_episode: boolean;
  warming_up: boolean;
  gap_minutes: number;
  config_version: string;
  source: z.infer<typeof sourceSchema>;
}

export const getDetectorSnapshotTool = defineTool({
  name: 'get_detector_snapshot',
  description:
    'Reads the detector row at or before the alert time: every volatility horizon, EWMA, Parkinson, volume ratio, baseline, z-score, percentile and warm-up state.',
  inputSchema,
  outputSchema,
  async run(input, ctx) {
    const symbol = input.symbol ?? ctx.alert.symbol;
    const asOf = input.at ?? ctx.alert.ts;
    const result = await ctx.db.query<SnapshotRow>(
      `SELECT symbol, ts, close, vol_5m, vol_15m, vol_1h, vol_24h, ewma, parkinson,
              volume_ratio, baseline_mean, baseline_std, z, percentile, tier,
              in_episode, warming_up, gap_minutes, config_version, source
         FROM volatility
        WHERE symbol = $1 AND ts <= $2
        ORDER BY ts DESC
        LIMIT 1`,
      [symbol, asOf],
    );

    const row = result.rows
      .filter((candidate) => Date.parse(toIso(candidate.ts)) <= Date.parse(asOf))
      .sort((a, b) => Date.parse(toIso(b.ts)) - Date.parse(toIso(a.ts)))[0];
    if (!row) {
      return {
        available: false as const,
        symbol,
        asOf,
        reason: 'no volatility row at or before the alert time',
      };
    }

    return {
      available: true as const,
      symbol,
      asOf,
      rowTs: toIso(row.ts),
      ageMinutes: minutesBetween(row.ts, asOf),
      close: row.close,
      vol5m: row.vol_5m,
      vol15m: row.vol_15m,
      vol1h: row.vol_1h,
      vol24h: row.vol_24h,
      ewma: row.ewma,
      parkinson: row.parkinson,
      volumeRatio: row.volume_ratio,
      baselineMean: row.baseline_mean,
      baselineStd: row.baseline_std,
      z: row.z,
      percentile: row.percentile,
      tier: row.tier,
      inEpisode: row.in_episode,
      warmingUp: row.warming_up,
      gapMinutes: row.gap_minutes,
      configVersion: row.config_version,
      source: row.source,
    };
  },
});
