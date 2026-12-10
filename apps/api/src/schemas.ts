import { z } from 'zod';
import {
  alertTypeSchema,
  investigationRequestSchema,
  isoTimestampSchema,
  sourceSchema,
  symbolSchema,
  symbols as symbolValues,
  thresholdProposalSchema,
} from '@volsentry/schemas';

// The response model lives in the shared package so the web app imports the
// same shapes; it is re-exported here for the API modules that already use
// this module as their schema entry point.
export {
  alertsResponseSchema,
  candlesResponseSchema,
  candleSchema,
  configResponseSchema,
  detectorThresholdsSchema,
  episodeSchema,
  episodesResponseSchema,
  evaluationSummarySchema,
  healthResponseSchema,
  investigationEventsResponseSchema,
  investigationResponseSchema,
  investigationsResponseSchema,
  investigationSummarySchema,
  limitationsResponseSchema,
  liveResponseSchema,
  pipelineResponseSchema,
  replayEventSchema,
  replayEventsResponseSchema,
  runningInvestigationsResponseSchema,
  thresholdsResponseSchema,
  volatilityPointSchema,
  volatilityResponseSchema,
} from '@volsentry/schemas';

/**
 * Query and body schemas for the HTTP layer. The response model lives in
 * `@volsentry/schemas` so the web app imports exactly the same shapes.
 */

const limit = (max: number, fallback: number) =>
  z.coerce.number().int().min(1).max(max).default(fallback);

const offset = z.coerce.number().int().min(0).default(0);

const symbolsCsv = z
  .string()
  .optional()
  .describe('Comma-separated symbols, for example BTCUSDT,ETHUSDT');

const from = isoTimestampSchema.optional().describe('ISO-8601 start timestamp (inclusive)');
const to = isoTimestampSchema.optional().describe('ISO-8601 end timestamp (inclusive)');

export const liveQuerySchema = z.object({ symbols: symbolsCsv }).strict();

export const volatilityQuerySchema = z
  .object({
    symbols: symbolsCsv,
    from,
    to,
    source: sourceSchema.optional(),
    bucket: z.coerce
      .number()
      .int()
      .min(1)
      .max(1440)
      .default(15)
      .describe('Aggregation bucket in minutes; 1 returns raw one-minute rows'),
    limit: limit(5000, 2000),
  })
  .strict();

export const candlesQuerySchema = z
  .object({
    symbol: symbolSchema,
    from,
    to,
    source: z.enum(['live', 'replay', 'archive']).optional(),
    limit: limit(20000, 5000),
  })
  .strict();

export const alertsQuerySchema = z
  .object({
    symbols: symbolsCsv,
    type: alertTypeSchema.optional(),
    from,
    to,
    source: sourceSchema.optional(),
    limit: limit(500, 50),
    offset,
  })
  .strict();

export const episodesQuerySchema = z
  .object({
    symbols: symbolsCsv,
    from,
    to,
    source: sourceSchema.optional(),
    limit: limit(500, 50),
    offset,
  })
  .strict();

export const investigationsQuerySchema = z
  .object({
    symbols: symbolsCsv,
    limit: limit(200, 20),
    offset,
  })
  .strict();

export const proposalsQuerySchema = z
  .object({
    status: z.enum(['pending', 'approved', 'rejected']).optional(),
    limit: limit(200, 50),
  })
  .strict();

export const streamQuerySchema = z
  .object({
    channels: z
      .string()
      .optional()
      .describe(
        'Comma-separated event channels: volatility, alerts, investigations, investigation-events',
      ),
    symbols: symbolsCsv,
  })
  .strict();

export const investigationParamsSchema = z.object({ id: z.string().min(1) });
export const proposalParamsSchema = z.object({ id: z.string().min(1) });
export const decisionBodySchema = z
  .object({ decidedBy: z.string().min(1).max(120).default('admin') })
  .strict();
export const manualInvestigationBodySchema = z
  .object({
    alertId: z.string().min(1),
    requestedBy: z.string().min(1).max(120).default('admin'),
  })
  .strict();
export const manualInvestigationResponseSchema = investigationRequestSchema;

/** A request that was accepted but not carried out, with the reason. */
export const acceptedResponseSchema = z.object({ status: z.string(), detail: z.string() }).strict();

export const proposalResponseSchema = thresholdProposalSchema;

export const allSymbols = symbolValues;
