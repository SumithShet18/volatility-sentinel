import { z } from 'zod';
import {
  isoTimestampSchema,
  nonNegativeNumberSchema,
  positiveNumberSchema,
  sourceSchema,
  symbolSchema,
  tierSchema,
} from './common.js';

export const alertTypeSchema = z.enum(['open', 'escalate', 'close']);
export type AlertType = z.infer<typeof alertTypeSchema>;

export const alertEventSchema = z
  .object({
    alertId: z.string().min(1),
    symbol: symbolSchema,
    type: alertTypeSchema,
    tier: tierSchema,
    episodeStart: isoTimestampSchema,
    ts: isoTimestampSchema,
    vol15m: positiveNumberSchema,
    baselineMean: positiveNumberSchema.nullable(),
    baselineStd: nonNegativeNumberSchema.nullable(),
    z: z.number().finite().nullable(),
    reason: z.string().min(1),
    configVersion: z.string().min(1),
    detectorVersion: z.string().min(1),
    source: sourceSchema,
  })
  .strict()
  .superRefine((alert, ctx) => {
    if (alert.type === 'open' && alert.tier === 'Normal') {
      ctx.addIssue({
        code: 'custom',
        path: ['tier'],
        message: 'An open alert cannot be Normal',
      });
    }

    if (alert.type === 'escalate' && alert.tier !== 'High') {
      ctx.addIssue({
        code: 'custom',
        path: ['tier'],
        message: 'An escalate alert must be High',
      });
    }

    if (Date.parse(alert.ts) < Date.parse(alert.episodeStart)) {
      ctx.addIssue({
        code: 'custom',
        path: ['ts'],
        message: 'ts cannot be before episodeStart',
      });
    }
  });

export type AlertEvent = z.infer<typeof alertEventSchema>;
