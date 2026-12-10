import { z } from 'zod';
import { isoTimestampSchema, symbolSchema, tierSchema } from '@volsentry/schemas';
import { defineTool } from './types.js';
import { mean, median, round, toIso } from './stats.js';

const inputSchema = z
  .object({
    symbol: symbolSchema.optional(),
    limit: z.number().int().min(1).max(20).optional(),
  })
  .strict();

const forwardReturnsSchema = z
  .object({
    h1: z.number().finite().nullable(),
    h4: z.number().finite().nullable(),
    h24: z.number().finite().nullable(),
  })
  .strict();

const summarySchema = z
  .object({
    horizonHours: z.number().int().positive(),
    samples: z.number().int().nonnegative(),
    mean: z.number().finite().nullable(),
    median: z.number().finite().nullable(),
    positiveShare: z.number().min(0).max(1).nullable(),
  })
  .strict();

const outputSchema = z
  .object({
    symbol: symbolSchema,
    asOf: isoTimestampSchema,
    features: z
      .object({
        vol15m: z.number().nonnegative(),
        z: z.number().finite(),
        volumeRatio: z.number().nonnegative().nullable(),
      })
      .strict()
      .nullable(),
    analogues: z.array(
      z
        .object({
          episodeId: z.string().min(1),
          start: isoTimestampSchema,
          distance: z.number().nonnegative(),
          maxTier: tierSchema,
          durationMinutes: z.number().nonnegative(),
          forwardReturns: forwardReturnsSchema,
        })
        .strict(),
    ),
    forwardSummary: z.array(summarySchema),
    minAnalogues: z.number().int().positive(),
    insufficientHistory: z.boolean(),
  })
  .strict();

interface FeatureRow {
  ts: Date | string;
  vol_15m: number | null;
  z: number | null;
  volume_ratio: number | null;
  peer_elevated: number | string;
}

interface AnalogueRow {
  episode_id: string;
  symbol: z.infer<typeof symbolSchema>;
  started_at: Date | string;
  closed_at: Date | string;
  max_tier: z.infer<typeof tierSchema>;
  vol_15m: number;
  z: number;
  volume_ratio: number | null;
  peer_elevated: number | string;
  close_start: number;
  close_1h: number | null;
  close_4h: number | null;
  close_24h: number | null;
  distance: number | string;
}

const MINUTE_MS = 60_000;

function forward(start: number | null, later: number | null): number | null {
  if (start === null || later === null || start <= 0) return null;
  return round(later / start - 1, 10);
}

export const findSimilarEpisodesTool = defineTool({
  name: 'find_similar_episodes',
  description:
    'Finds closed historical episodes nearest to the current z-score, volatility level, volume ratio and peer state, and reports what price did in the following 1, 4 and 24 hours as descriptive statistics. Never looks at episodes that start after the alert time.',
  inputSchema,
  outputSchema,
  async run(input, ctx) {
    const symbol = input.symbol ?? ctx.alert.symbol;
    const limit = input.limit ?? ctx.config.agents.tools.defaults.analogueLimit;
    const minAnalogues = ctx.config.agents.tools.defaults.minAnalogues;
    const asOf = new Date(ctx.alert.ts);

    const featureResult = await ctx.db.query<FeatureRow>(
      `SELECT v.ts, v.vol_15m, v.z, v.volume_ratio,
              (SELECT count(*)::int FROM volatility p
                WHERE p.ts = v.ts AND p.symbol <> v.symbol AND p.tier <> 'Normal')
                AS peer_elevated
         FROM volatility v
        WHERE v.symbol = $1 AND v.ts <= $2
        ORDER BY v.ts DESC
        LIMIT 1`,
      [symbol, asOf.toISOString()],
    );
    const feature = featureResult.rows.find((row) => Date.parse(toIso(row.ts)) <= asOf.getTime());
    if (!feature || feature.z === null || feature.vol_15m === null) {
      return {
        symbol,
        asOf: asOf.toISOString(),
        features: null,
        analogues: [],
        forwardSummary: [],
        minAnalogues,
        insufficientHistory: true,
      };
    }

    const result = await ctx.db.query<AnalogueRow>(
      `WITH candidates AS (
         SELECT e.alert_id AS episode_id, e.symbol, e.started_at, e.closed_at, e.max_tier,
                v.ts AS feature_ts, v.vol_15m, v.z, v.volume_ratio, v.close AS close_start
           FROM episodes e
           LEFT JOIN LATERAL (
             SELECT vv.ts, vv.vol_15m, vv.z, vv.volume_ratio, vv.close
               FROM volatility vv
              WHERE vv.symbol = e.symbol AND vv.ts >= e.started_at
              ORDER BY vv.ts ASC
              LIMIT 1
           ) v ON TRUE
          WHERE e.closed_at IS NOT NULL
            AND e.symbol = $2
            AND e.started_at < $1::timestamptz - interval '24 hours'
            AND v.z IS NOT NULL
            AND v.vol_15m IS NOT NULL
       ),
       peers AS (
         -- One grouped pass over the elevated rows in range, instead of a
         -- correlated subquery per candidate episode.
         SELECT p.ts, count(*)::int AS n
           FROM volatility p
          WHERE p.ts >= (SELECT min(feature_ts) FROM candidates)
            AND p.ts <= $1::timestamptz
            AND p.symbol <> $2
            AND p.tier <> 'Normal'
          GROUP BY p.ts
       ),
       ranked AS (
         SELECT c.episode_id, c.symbol, c.started_at, c.closed_at, c.max_tier,
                c.vol_15m, c.z, c.volume_ratio, c.close_start,
                COALESCE(peers.n, 0) AS peer_elevated,
                (abs(c.z - $3::float8) / GREATEST($4::float8, 0.1)
                 + abs(c.vol_15m - $5::float8) / GREATEST($5::float8, 0.0000001)
                 + abs(COALESCE(c.volume_ratio, 1) - $6::float8) / GREATEST($6::float8, 0.1)
                 + abs(COALESCE(peers.n, 0) - $7::int)) AS distance
           FROM candidates c
           LEFT JOIN peers ON peers.ts = c.feature_ts
       )
       SELECT r.*,
              c1.close AS close_1h,
              c4.close AS close_4h,
              c24.close AS close_24h
         FROM (SELECT * FROM ranked ORDER BY distance ASC LIMIT $8) r
         LEFT JOIN LATERAL (
           SELECT cc.close FROM candles cc
            WHERE cc.symbol = r.symbol
              AND cc.ts >= r.started_at + interval '1 hour'
              AND cc.ts <= $1::timestamptz
            ORDER BY cc.ts ASC LIMIT 1
         ) c1 ON TRUE
         LEFT JOIN LATERAL (
           SELECT cc.close FROM candles cc
            WHERE cc.symbol = r.symbol
              AND cc.ts >= r.started_at + interval '4 hours'
              AND cc.ts <= $1::timestamptz
            ORDER BY cc.ts ASC LIMIT 1
         ) c4 ON TRUE
         LEFT JOIN LATERAL (
           SELECT cc.close FROM candles cc
            WHERE cc.symbol = r.symbol
              AND cc.ts >= r.started_at + interval '24 hours'
              AND cc.ts <= $1::timestamptz
            ORDER BY cc.ts ASC LIMIT 1
         ) c24 ON TRUE
        ORDER BY r.distance ASC`,
      [
        asOf.toISOString(),
        symbol,
        feature.z,
        ctx.config.detector.elevatedZ,
        feature.vol_15m,
        feature.volume_ratio ?? 1,
        Number(feature.peer_elevated),
        limit,
      ],
    );

    const analogues = result.rows
      .filter((row) => Date.parse(toIso(row.started_at)) < asOf.getTime())
      .map((row) => {
        const startedAt = toIso(row.started_at);
        const start = Date.parse(startedAt);
        const durationMinutes =
          row.closed_at === null
            ? 0
            : Math.max(0, (Date.parse(toIso(row.closed_at)) - start) / MINUTE_MS);
        return {
          episodeId: row.episode_id,
          start: startedAt,
          distance: round(Number(row.distance), 6),
          maxTier: row.max_tier,
          durationMinutes,
          forwardReturns: {
            h1: forward(row.close_start, row.close_1h),
            h4: forward(row.close_start, row.close_4h),
            h24: forward(row.close_start, row.close_24h),
          },
        };
      });

    return {
      symbol,
      asOf: asOf.toISOString(),
      features: {
        vol15m: feature.vol_15m,
        z: feature.z,
        volumeRatio: feature.volume_ratio,
      },
      analogues,
      forwardSummary: summarise(analogues),
      minAnalogues,
      insufficientHistory: analogues.length < minAnalogues,
    };
  },
});

function summarise(
  analogues: ReadonlyArray<{
    forwardReturns: { h1: number | null; h4: number | null; h24: number | null };
  }>,
): Array<{
  horizonHours: number;
  samples: number;
  mean: number | null;
  median: number | null;
  positiveShare: number | null;
}> {
  const horizons: Array<{ hours: number; key: 'h1' | 'h4' | 'h24' }> = [
    { hours: 1, key: 'h1' },
    { hours: 4, key: 'h4' },
    { hours: 24, key: 'h24' },
  ];

  return horizons.map(({ hours, key }) => {
    const values = analogues
      .map((analogue) => analogue.forwardReturns[key])
      .filter((value): value is number => value !== null);
    const middle = median(values);
    return {
      horizonHours: hours,
      samples: values.length,
      mean: values.length > 0 ? round(mean(values), 10) : null,
      median: middle === null ? null : round(middle, 10),
      positiveShare:
        values.length > 0
          ? round(values.filter((value) => value > 0).length / values.length, 6)
          : null,
    };
  });
}
