import { z } from 'zod';
import {
  alertTypeSchema,
  isoTimestampSchema,
  sourceSchema,
  symbolSchema,
  tierSchema,
} from '@volsentry/schemas';
import { defineTool } from './types.js';
import { toIso, toIsoOrNull } from './stats.js';

const inputSchema = z.object({ alertId: z.string().min(1).optional() }).strict();

const episodeSchema = z
  .object({
    alertId: z.string().min(1),
    symbol: symbolSchema,
    tier: tierSchema,
    maxTier: tierSchema,
    startedAt: isoTimestampSchema,
    lastAlertAt: isoTimestampSchema,
    closedAt: isoTimestampSchema.nullable(),
    source: sourceSchema,
  })
  .strict();

const outputSchema = z
  .object({
    alertId: z.string().min(1),
    type: alertTypeSchema,
    symbol: symbolSchema,
    tier: tierSchema,
    episodeStart: isoTimestampSchema,
    ts: isoTimestampSchema,
    vol15m: z.number().positive(),
    baselineMean: z.number().positive().nullable(),
    baselineStd: z.number().nonnegative().nullable(),
    z: z.number().finite().nullable(),
    reason: z.string().min(1),
    configVersion: z.string().min(1),
    detectorVersion: z.string().min(1),
    source: sourceSchema,
    episode: episodeSchema.nullable(),
  })
  .strict();

interface AlertRow {
  alert_id: string;
  type: 'open' | 'escalate' | 'close';
  symbol: z.infer<typeof symbolSchema>;
  tier: z.infer<typeof tierSchema>;
  episode_start: Date | string;
  ts: Date | string;
  vol_15m: number;
  baseline_mean: number | null;
  baseline_std: number | null;
  z: number | null;
  reason: string;
  config_version: string;
  detector_version: string;
  source: z.infer<typeof sourceSchema>;
  episode_alert_id: string | null;
  episode_symbol: z.infer<typeof symbolSchema> | null;
  episode_tier: z.infer<typeof tierSchema> | null;
  episode_max_tier: z.infer<typeof tierSchema> | null;
  episode_started_at: Date | string | null;
  episode_last_alert_at: Date | string | null;
  episode_closed_at: Date | string | null;
  episode_source: z.infer<typeof sourceSchema> | null;
}

export const getAlertContextTool = defineTool({
  name: 'get_alert_context',
  description:
    'Reads the stored alert that triggered this investigation, including the detector reason and the episode it belongs to.',
  inputSchema,
  outputSchema,
  async run(input, ctx) {
    const alertId = input.alertId ?? ctx.alert.alertId;
    const result = await ctx.db.query<AlertRow>(
      `SELECT a.alert_id, a.type, a.symbol, a.tier, a.episode_start, a.ts, a.vol_15m,
              a.baseline_mean, a.baseline_std, a.z, a.reason, a.config_version,
              a.detector_version, a.source,
              e.alert_id AS episode_alert_id, e.symbol AS episode_symbol,
              e.tier AS episode_tier, e.max_tier AS episode_max_tier,
              e.started_at AS episode_started_at, e.last_alert_at AS episode_last_alert_at,
              e.closed_at AS episode_closed_at, e.source AS episode_source
         FROM alerts a
         LEFT JOIN episodes e ON e.alert_id = a.alert_id
        WHERE a.alert_id = $1 AND a.ts <= $2
        ORDER BY a.ts DESC
        LIMIT 1`,
      [alertId, ctx.alert.ts],
    );

    const row = result.rows[0];
    if (!row || Date.parse(toIso(row.ts)) > Date.parse(ctx.alert.ts)) {
      throw new Error(`alert ${alertId} is not stored at or before the alert time`);
    }

    return {
      alertId: row.alert_id,
      type: row.type,
      symbol: row.symbol,
      tier: row.tier,
      episodeStart: toIso(row.episode_start),
      ts: toIso(row.ts),
      vol15m: row.vol_15m,
      baselineMean: row.baseline_mean,
      baselineStd: row.baseline_std,
      z: row.z,
      reason: row.reason,
      configVersion: row.config_version,
      detectorVersion: row.detector_version,
      source: row.source,
      episode:
        row.episode_alert_id === null
          ? null
          : {
              alertId: row.episode_alert_id,
              symbol: row.episode_symbol ?? row.symbol,
              tier: row.episode_tier ?? row.tier,
              maxTier: row.episode_max_tier ?? row.tier,
              startedAt: toIso(row.episode_started_at ?? row.episode_start),
              lastAlertAt: toIso(row.episode_last_alert_at ?? row.ts),
              closedAt: toIsoOrNull(row.episode_closed_at),
              source: row.episode_source ?? row.source,
            },
    };
  },
});
