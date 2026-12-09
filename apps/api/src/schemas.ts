import { z } from 'zod';
import {
  agentPlanSchema,
  agentTraceSchema,
  alertTypeSchema,
  handoffSchema,
  investigationRequestSchema,
  investigationReportSchema,
  isoTimestampSchema,
  riskLevelSchema,
  sourceSchema,
  symbolSchema,
  symbols as symbolValues,
  thresholdProposalSchema,
  tierSchema,
} from '@volsentry/schemas';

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
      .describe('Comma-separated event channels: volatility, alerts, investigations'),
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

export const volatilityPointSchema = z
  .object({
    symbol: symbolSchema,
    ts: isoTimestampSchema,
    close: z.number(),
    vol5m: z.number().nullable(),
    vol15m: z.number().nullable(),
    vol1h: z.number().nullable(),
    vol24h: z.number().nullable(),
    ewma: z.number().nullable(),
    parkinson: z.number().nullable(),
    volumeRatio: z.number().nullable(),
    baselineMean: z.number().nullable(),
    baselineStd: z.number().nullable(),
    z: z.number().nullable(),
    percentile: z.number().nullable(),
    tier: tierSchema,
    inEpisode: z.boolean(),
    warmingUp: z.boolean(),
    gapMinutes: z.number().int(),
    source: sourceSchema,
  })
  .strict();

export const candleSchema = z
  .object({
    symbol: symbolSchema,
    openTime: z.number().int(),
    closeTime: z.number().int(),
    open: z.number(),
    high: z.number(),
    low: z.number(),
    close: z.number(),
    volume: z.number(),
    quoteVolume: z.number(),
    trades: z.number().int(),
    source: z.enum(['live', 'replay', 'archive']),
  })
  .strict();

export const episodeSchema = z
  .object({
    alertId: z.string(),
    symbol: symbolSchema,
    tier: tierSchema,
    maxTier: tierSchema,
    startedAt: isoTimestampSchema,
    lastAlertAt: isoTimestampSchema,
    closedAt: isoTimestampSchema.nullable(),
    source: sourceSchema,
  })
  .strict();

const alertSchema = z
  .object({
    alertId: z.string(),
    symbol: symbolSchema,
    type: alertTypeSchema,
    tier: tierSchema,
    episodeStart: isoTimestampSchema,
    ts: isoTimestampSchema,
    vol15m: z.number(),
    baselineMean: z.number().nullable(),
    baselineStd: z.number().nullable(),
    z: z.number().nullable(),
    reason: z.string(),
    configVersion: z.string(),
    detectorVersion: z.string(),
    source: sourceSchema,
  })
  .strict();

export const liveResponseSchema = z
  .object({
    serverTime: isoTimestampSchema,
    symbols: z.array(symbolSchema),
    latest: z.array(volatilityPointSchema),
    alerts: z.array(alertSchema),
  })
  .strict();

export const volatilityResponseSchema = z
  .object({
    bucketMinutes: z.number().int(),
    rows: z.array(volatilityPointSchema),
  })
  .strict();

export const candlesResponseSchema = z
  .object({ symbol: symbolSchema, rows: z.array(candleSchema) })
  .strict();

export const alertsResponseSchema = z
  .object({
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
    rows: z.array(alertSchema),
  })
  .strict();

export const episodesResponseSchema = z
  .object({
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
    rows: z.array(episodeSchema),
  })
  .strict();

const investigationSummarySchema = z
  .object({
    investigationId: z.string(),
    alertId: z.string(),
    symbol: symbolSchema,
    createdAt: isoTimestampSchema,
    riskLevel: riskLevelSchema,
    riskScore: z.number().int(),
    headline: z.string(),
  })
  .strict();

export const investigationsResponseSchema = z
  .object({
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
    rows: z.array(investigationSummarySchema),
  })
  .strict();

export const investigationResponseSchema = z
  .object({
    source: sourceSchema,
    insertedAt: isoTimestampSchema,
    report: investigationReportSchema,
    plan: agentPlanSchema.nullable(),
    plans: z.array(agentPlanSchema),
    traces: z.array(agentTraceSchema),
    handoffs: z.array(handoffSchema),
    proposal: thresholdProposalSchema.nullable(),
  })
  .strict();

export const thresholdsResponseSchema = z
  .object({
    configVersion: z.string(),
    detector: z.object({
      elevatedZ: z.number(),
      highZ: z.number(),
      exitZ: z.number(),
      cooldownMinutes: z.number().int(),
      baselineWindowMinutes: z.number().int(),
      baselineGridMinutes: z.number().int(),
      baselinePoints: z.number().int(),
      minBaselinePoints: z.number().int(),
      ewmaLambda: z.number(),
    }),
    proposals: z.array(thresholdProposalSchema),
  })
  .strict();

export const configResponseSchema = z
  .object({
    app: z.object({ name: z.string(), env: z.string() }),
    symbols: z.array(symbolSchema),
    replay: z.boolean(),
    configVersion: z.string(),
    detector: z.record(z.string(), z.unknown()),
  })
  .strict();

const lagPartitionSchema = z
  .object({
    topic: z.string(),
    partition: z.number().int(),
    committed: z.number().nullable(),
    logEnd: z.number().nullable(),
    lag: z.number().nullable(),
  })
  .strict();

const consumerGroupSchema = z
  .object({
    groupId: z.string(),
    state: z.string(),
    members: z.number().int(),
    totalLag: z.number().nullable(),
    partitions: z.array(lagPartitionSchema),
    error: z.string().optional(),
  })
  .strict();

const topicHealthSchema = z
  .object({
    topic: z.string(),
    partitions: z.number().int(),
    messages: z.number(),
  })
  .strict();

const serviceHealthSchema = z
  .object({
    name: z.string(),
    url: z.string(),
    status: z.enum(['ok', 'unavailable']),
    latencyMs: z.number().nullable(),
    detail: z.record(z.string(), z.unknown()).nullable(),
  })
  .strict();

const freshnessSchema = z
  .object({
    symbol: symbolSchema,
    latestVolatility: isoTimestampSchema.nullable(),
    latestCandle: isoTimestampSchema.nullable(),
    latestAlert: isoTimestampSchema.nullable(),
    volatilityRows: z.number().int(),
    candleRows: z.number().int(),
    alertRows: z.number().int(),
  })
  .strict();

export const pipelineResponseSchema = z
  .object({
    generatedAt: isoTimestampSchema,
    database: z.object({ status: z.enum(['ok', 'unavailable']), latencyMs: z.number().nullable() }),
    broker: z.object({
      status: z.enum(['ok', 'unavailable']),
      brokers: z.array(z.string()),
      error: z.string().nullable(),
    }),
    groups: z.array(consumerGroupSchema),
    topics: z.array(topicHealthSchema),
    services: z.array(serviceHealthSchema),
    freshness: z.array(freshnessSchema),
  })
  .strict();

export const healthResponseSchema = z
  .object({
    status: z.enum(['ok', 'degraded']),
    replay: z.boolean(),
    database: z.enum(['ok', 'unavailable']),
    kafka: z.enum(['ok', 'unavailable']),
    sseClients: z.number().int(),
  })
  .strict();

export const acceptedResponseSchema = z.object({ status: z.string(), detail: z.string() }).strict();

export const proposalResponseSchema = thresholdProposalSchema;

export const allSymbols = symbolValues;
