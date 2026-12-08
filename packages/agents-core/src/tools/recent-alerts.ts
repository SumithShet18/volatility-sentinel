import { z } from 'zod';
import { alertTypeSchema, isoTimestampSchema, symbolSchema, tierSchema } from '@volsentry/schemas';
import { defineTool } from './types.js';
import { minutesBetween, toIso, toIsoOrNull } from './stats.js';

const inputSchema = z
  .object({
    symbol: symbolSchema.optional(),
    days: z.number().int().min(1).max(365).optional(),
    limit: z.number().int().min(1).max(200).optional(),
  })
  .strict();

const alertRowSchema = z
  .object({
    alertId: z.string().min(1),
    type: alertTypeSchema,
    tier: tierSchema,
    ts: isoTimestampSchema,
    z: z.number().finite().nullable(),
    episodeStart: isoTimestampSchema,
  })
  .strict();

const outputSchema = z
  .object({
    symbol: symbolSchema,
    from: isoTimestampSchema,
    to: isoTimestampSchema,
    days: z.number().int().positive(),
    alerts: z.array(alertRowSchema),
    episodes: z.array(
      z
        .object({
          episodeId: z.string().min(1),
          tier: tierSchema,
          maxTier: tierSchema,
          startedAt: isoTimestampSchema,
          closedAt: isoTimestampSchema.nullable(),
          durationMinutes: z.number().nonnegative(),
          alertCount: z.number().int().positive(),
          maxZ: z.number().finite().nullable(),
        })
        .strict(),
    ),
  })
  .strict();

interface RecentRow {
  alert_id: string;
  type: z.infer<typeof alertTypeSchema>;
  tier: z.infer<typeof tierSchema>;
  ts: Date | string;
  z: number | null;
  episode_start: Date | string;
  max_tier: z.infer<typeof tierSchema> | null;
  closed_at: Date | string | null;
}

export const getRecentAlertsTool = defineTool({
  name: 'get_recent_alerts',
  description:
    'Lists recent alerts and closed episodes for a symbol before the alert time, with duration and peak z, so the agent can judge whether this is a recurring pattern.',
  inputSchema,
  outputSchema,
  async run(input, ctx) {
    const symbol = input.symbol ?? ctx.alert.symbol;
    const days = input.days ?? ctx.config.agents.tools.defaults.recentAlertsDays;
    const limit = input.limit ?? 100;
    const to = new Date(ctx.alert.ts);
    const from = new Date(to.getTime() - days * 24 * 60 * 60_000);

    const result = await ctx.db.query<RecentRow>(
      `SELECT a.alert_id, a.type, a.tier, a.ts, a.z, a.episode_start,
              e.max_tier, e.closed_at
         FROM alerts a
         LEFT JOIN episodes e ON e.alert_id = a.alert_id
        WHERE a.symbol = $1 AND a.ts > $2 AND a.ts <= $3
        ORDER BY a.ts DESC
        LIMIT $4`,
      [symbol, from.toISOString(), to.toISOString(), limit],
    );

    const rows = result.rows.filter(
      (row) => Date.parse(toIso(row.ts)) <= Date.parse(to.toISOString()),
    );

    const alerts = rows.map((row) => ({
      alertId: row.alert_id,
      type: row.type,
      tier: row.tier,
      ts: toIso(row.ts),
      z: row.z,
      episodeStart: toIso(row.episode_start),
    }));

    const groups = new Map<string, RecentRow[]>();
    for (const row of rows) {
      const key = toIso(row.episode_start);
      const group = groups.get(key);
      if (group) group.push(row);
      else groups.set(key, [row]);
    }

    const episodes = [...groups.entries()]
      .map(([startedAt, rows]) => {
        const sorted = [...rows].sort((a, b) => Date.parse(toIso(a.ts)) - Date.parse(toIso(b.ts)));
        const opener = sorted.find((row) => row.type === 'open') ?? sorted[0]!;
        const closed = sorted.find((row) => row.type === 'close');
        const maxZ = sorted.reduce<number | null>(
          (best, row) => (row.z === null ? best : best === null ? row.z : Math.max(best, row.z)),
          null,
        );
        return {
          episodeId: opener.alert_id,
          tier: opener.tier,
          maxTier: rows.find((row) => row.max_tier !== null)?.max_tier ?? opener.tier,
          startedAt,
          closedAt: toIsoOrNull(closed?.ts ?? rows[0]?.closed_at ?? null),
          durationMinutes: minutesBetween(
            startedAt,
            closed?.ts ?? rows[0]?.closed_at ?? ctx.alert.ts,
          ),
          alertCount: rows.length,
          maxZ,
        };
      })
      .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));

    return {
      symbol,
      from: from.toISOString(),
      to: to.toISOString(),
      days,
      alerts,
      episodes,
    };
  },
});
