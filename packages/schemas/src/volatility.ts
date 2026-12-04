import { z } from 'zod';
import {
  epochMsSchema,
  isoTimestampSchema,
  nonNegativeNumberSchema,
  positiveNumberSchema,
  sourceSchema,
  symbolSchema,
  tierSchema,
} from './common.js';

export const volatilityRowSchema = z
  .object({
    symbol: symbolSchema,
    ts: isoTimestampSchema,
    openTime: epochMsSchema,
    close: positiveNumberSchema,
    vol5m: positiveNumberSchema.nullable(),
    vol15m: positiveNumberSchema.nullable(),
    vol1h: positiveNumberSchema.nullable(),
    vol24h: positiveNumberSchema.nullable(),
    ewma: positiveNumberSchema.nullable(),
    parkinson: positiveNumberSchema.nullable(),
    volumeRatio: nonNegativeNumberSchema.nullable(),
    baselineMean: positiveNumberSchema.nullable(),
    baselineStd: nonNegativeNumberSchema.nullable(),
    z: z.number().finite().nullable(),
    percentile: z.number().min(0).max(100).nullable(),
    tier: tierSchema,
    inEpisode: z.boolean(),
    warmingUp: z.boolean(),
    gapMinutes: z.number().int().nonnegative(),
    latencyMs: z.number().int().nonnegative().nullable(),
    configVersion: z.string().min(1),
    source: sourceSchema,
  })
  .strict();

export type VolatilityRow = z.infer<typeof volatilityRowSchema>;
