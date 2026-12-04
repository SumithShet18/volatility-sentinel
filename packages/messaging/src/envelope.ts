import type { z } from 'zod';
import { dlqEnvelopeSchema, type DlqEnvelope } from '@volsentry/schemas';

export const SCHEMA_VERSION = '1';

export type DecodeResult<T> = { ok: true; value: T } | { ok: false; error: string };

/** Parses JSON and validates it against a zod schema without throwing. */
export function decodeMessage<T>(raw: Buffer | string, schema: z.ZodType<T>): DecodeResult<T> {
  let parsed: unknown;

  try {
    parsed = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8'));
  } catch (error) {
    return { ok: false, error: `Invalid JSON: ${(error as Error).message}` };
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    return { ok: false, error: result.error.issues.map((issue) => issue.message).join('; ') };
  }

  return { ok: true, value: result.data };
}

export interface DlqInput {
  topic: string;
  partition: number;
  offset: string;
  error: string;
  payload: string;
  failedAt?: Date;
}

/** Builds the validated DLQ envelope written when a message cannot be processed. */
export function buildDlqEnvelope(input: DlqInput): DlqEnvelope {
  return dlqEnvelopeSchema.parse({
    topic: input.topic,
    partition: input.partition,
    offset: input.offset,
    error: input.error.slice(0, 2000),
    schemaVersion: SCHEMA_VERSION,
    failedAt: (input.failedAt ?? new Date()).toISOString(),
    payload: input.payload,
  });
}
