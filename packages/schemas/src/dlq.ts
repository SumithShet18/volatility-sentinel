import { z } from 'zod';
import { isoTimestampSchema } from './common.js';

export const dlqEnvelopeSchema = z
  .object({
    topic: z.string().min(1),
    partition: z.number().int().nonnegative(),
    offset: z.string().min(1),
    error: z.string().min(1),
    schemaVersion: z.string().min(1),
    failedAt: isoTimestampSchema,
    payload: z.string(),
  })
  .strict();

export type DlqEnvelope = z.infer<typeof dlqEnvelopeSchema>;
