import { z } from 'zod';
import { agentPlanSchema, agentTraceSchema, handoffSchema } from './agent.js';
import { alertTypeSchema } from './alert.js';
import { isoTimestampSchema, sourceSchema, symbolSchema, tierSchema } from './common.js';
import { investigationReportSchema, riskLevelSchema } from './investigation.js';
import { thresholdProposalSchema } from './threshold.js';

/**
 * The public API response model. Both the API service and the web app import
 * these schemas, so the browser never keeps a hand-written mirror of a
 * response shape: a drifting endpoint fails validation instead of rendering
 * invented values.
 */

export const healthResponseSchema = z
  .object({
    status: z.enum(['ok', 'degraded']),
    replay: z.boolean(),
    database: z.enum(['ok', 'unavailable']),
    kafka: z.enum(['ok', 'unavailable']),
    sseClients: z.number().int(),
  })
  .strict();

export type HealthResponse = z.infer<typeof healthResponseSchema>;

/** How the agent layer is currently answering: a live model, recorded replies or a rule-based stub. */
export const llmModeSchema = z.enum(['live', 'recorded', 'stub']);
export type LlmMode = z.infer<typeof llmModeSchema>;

export const newsProviderModeSchema = z.enum(['tavily', 'cassette', 'none']);
export type NewsProviderMode = z.infer<typeof newsProviderModeSchema>;

export const configResponseSchema = z
  .object({
    app: z.object({
      name: z.string(),
      env: z.string(),
      version: z.string(),
      commit: z.string(),
      repositoryUrl: z.string(),
    }),
    symbols: z.array(symbolSchema),
    replay: z.boolean(),
    configVersion: z.string(),
    detector: z.record(z.string(), z.unknown()),
    llm: z.object({
      mode: llmModeSchema,
      /** Present only when the mode is `live`; the model id is public configuration. */
      model: z.string().min(1).optional(),
    }),
    news: z.object({ provider: newsProviderModeSchema }),
    features: z.object({
      replay: z.boolean(),
      evaluation: z.boolean(),
    }),
    /** The published risk weights and bands; both are public configuration. */
    risk: z.object({
      weights: z.object({
        z: z.number(),
        volume: z.number(),
        peers: z.number(),
        analogue: z.number(),
      }),
      bands: z.object({
        medium: z.number().int(),
        high: z.number().int(),
        critical: z.number().int(),
      }),
    }),
  })
  .strict();

export type ConfigResponse = z.infer<typeof configResponseSchema>;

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

export type VolatilityPoint = z.infer<typeof volatilityPointSchema>;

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

export type Candle = z.infer<typeof candleSchema>;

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

export type Episode = z.infer<typeof episodeSchema>;

export const alertSchema = z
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

export type AlertRow = z.infer<typeof alertSchema>;

export const liveResponseSchema = z
  .object({
    serverTime: isoTimestampSchema,
    symbols: z.array(symbolSchema),
    latest: z.array(volatilityPointSchema),
    alerts: z.array(alertSchema),
  })
  .strict();

export type LiveResponse = z.infer<typeof liveResponseSchema>;

export const volatilityResponseSchema = z
  .object({
    bucketMinutes: z.number().int(),
    rows: z.array(volatilityPointSchema),
  })
  .strict();

export type VolatilityResponse = z.infer<typeof volatilityResponseSchema>;

export const candlesResponseSchema = z
  .object({ symbol: symbolSchema, rows: z.array(candleSchema) })
  .strict();

export type CandlesResponse = z.infer<typeof candlesResponseSchema>;

export const alertsResponseSchema = z
  .object({
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
    rows: z.array(alertSchema),
  })
  .strict();

export type AlertsResponse = z.infer<typeof alertsResponseSchema>;

export const episodesResponseSchema = z
  .object({
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
    rows: z.array(episodeSchema),
  })
  .strict();

export type EpisodesResponse = z.infer<typeof episodesResponseSchema>;

export const investigationSummarySchema = z
  .object({
    investigationId: z.string(),
    alertId: z.string(),
    symbol: symbolSchema,
    createdAt: isoTimestampSchema,
    riskLevel: riskLevelSchema,
    riskScore: z.number().int(),
    headline: z.string(),
    source: sourceSchema,
    /** How many agents produced a finding for this investigation. */
    agentCount: z.number().int().nonnegative(),
    /** True when the report carries at least one degraded flag. */
    degraded: z.boolean(),
  })
  .strict();

export type InvestigationSummary = z.infer<typeof investigationSummarySchema>;

export const investigationsResponseSchema = z
  .object({
    total: z.number().int(),
    limit: z.number().int(),
    offset: z.number().int(),
    rows: z.array(investigationSummarySchema),
  })
  .strict();

export type InvestigationsResponse = z.infer<typeof investigationsResponseSchema>;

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

export type InvestigationResponse = z.infer<typeof investigationResponseSchema>;

export const detectorThresholdsSchema = z
  .object({
    elevatedZ: z.number(),
    highZ: z.number(),
    exitZ: z.number(),
    cooldownMinutes: z.number().int(),
    baselineWindowMinutes: z.number().int(),
    baselineGridMinutes: z.number().int(),
    baselinePoints: z.number().int(),
    minBaselinePoints: z.number().int(),
    ewmaLambda: z.number(),
  })
  .strict();

export type DetectorThresholds = z.infer<typeof detectorThresholdsSchema>;

export const thresholdsResponseSchema = z
  .object({
    configVersion: z.string(),
    detector: detectorThresholdsSchema,
    proposals: z.array(thresholdProposalSchema),
  })
  .strict();

export type ThresholdsResponse = z.infer<typeof thresholdsResponseSchema>;

export const lagPartitionSchema = z
  .object({
    topic: z.string(),
    partition: z.number().int(),
    committed: z.number().nullable(),
    logEnd: z.number().nullable(),
    lag: z.number().nullable(),
  })
  .strict();

export const consumerGroupSchema = z
  .object({
    groupId: z.string(),
    state: z.string(),
    members: z.number().int(),
    totalLag: z.number().nullable(),
    partitions: z.array(lagPartitionSchema),
    error: z.string().optional(),
  })
  .strict();

export const topicHealthSchema = z
  .object({
    topic: z.string(),
    partitions: z.number().int(),
    messages: z.number().int(),
  })
  .strict();

export const serviceHealthSchema = z
  .object({
    name: z.string(),
    url: z.string(),
    status: z.enum(['ok', 'unavailable']),
    latencyMs: z.number().nullable(),
    detail: z.record(z.string(), z.unknown()).nullable(),
  })
  .strict();

export const freshnessSchema = z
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

export type PipelineResponse = z.infer<typeof pipelineResponseSchema>;

/**
 * One live agent progress event. The payload carries no secret and no raw
 * prompt; it is a short, human-readable summary of what the graph just did.
 */
export const investigationEventTypeSchema = z.enum([
  'plan_created',
  'node_started',
  'node_finished',
  'tool_called',
  'handoff',
  'route_decision',
  'verifier_result',
  'completed',
  'failed',
]);

export type InvestigationEventType = z.infer<typeof investigationEventTypeSchema>;

export const investigationEventSchema = z
  .object({
    investigationId: z.string().min(1),
    seq: z.number().int().min(0),
    type: investigationEventTypeSchema,
    node: z.string().min(1).nullable(),
    summary: z.string().min(1),
    payload: z.record(z.string(), z.unknown()),
    ts: isoTimestampSchema,
  })
  .strict();

export type InvestigationEvent = z.infer<typeof investigationEventSchema>;

export const investigationEventsResponseSchema = z
  .object({
    investigationId: z.string().min(1),
    events: z.array(investigationEventSchema),
  })
  .strict();

export type InvestigationEventsResponse = z.infer<typeof investigationEventsResponseSchema>;

/** The committed evaluation results, served read-only by the API. */
export const evaluationSummarySchema = z
  .object({
    runDate: isoTimestampSchema,
    commit: z.string().min(1),
    model: z.string().min(1),
    detector: z
      .object({
        precision: z.number(),
        recall: z.number(),
        detectionDelayMinutes: z.number().nullable(),
        falseAlertsPerWeek: z.number().nullable(),
        events: z.number().int(),
        points: z.array(
          z.object({
            recall: z.number(),
            precision: z.number(),
            label: z.string(),
          }),
        ),
      })
      .strict(),
    agents: z
      .object({
        factCheckScore: z.number().nullable(),
        sourceValidity: z.number().nullable(),
        routeAccuracy: z.number().nullable(),
        degradedRate: z.number().nullable(),
        latencyMs: z.number().nullable(),
        tokens: z.number().int().nullable(),
        costUsd: z.number().nullable(),
        baseline: z
          .object({
            factCheckScore: z.number().nullable(),
            sourceValidity: z.number().nullable(),
            routeAccuracy: z.number().nullable(),
            latencyMs: z.number().nullable(),
            tokens: z.number().int().nullable(),
            costUsd: z.number().nullable(),
          })
          .strict(),
      })
      .strict(),
    limitations: z.array(z.string()),
    command: z.string().min(1),
  })
  .strict();

export type EvaluationSummary = z.infer<typeof evaluationSummarySchema>;

/** A labelled historical event a visitor can replay through the real system. */
export const replayEventSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    date: z.string().min(1),
    description: z.string().min(1),
    symbols: z.array(symbolSchema).min(1),
    from: isoTimestampSchema,
    to: isoTimestampSchema,
  })
  .strict();

export type ReplayEvent = z.infer<typeof replayEventSchema>;

export const replayEventsResponseSchema = z.object({ events: z.array(replayEventSchema) }).strict();

export type ReplayEventsResponse = z.infer<typeof replayEventsResponseSchema>;

export const errorResponseSchema = z
  .object({ error: z.string(), detail: z.string().optional() })
  .passthrough();

export type ErrorResponse = z.infer<typeof errorResponseSchema>;

/** Investigations that have started but have not produced a report yet. */
export const runningInvestigationsResponseSchema = z
  .object({
    rows: z.array(
      z.object({
        investigationId: z.string(),
        alertId: z.string(),
        symbol: symbolSchema,
        startedAt: isoTimestampSchema,
        stage: z.string(),
        summary: z.string(),
      }),
    ),
  })
  .strict();

export type RunningInvestigationsResponse = z.infer<typeof runningInvestigationsResponseSchema>;

/** The known limitations, read from `docs/limitations.md`. */ export const limitationsResponseSchema =
  z
    .object({
      limitations: z.array(
        z.object({
          heading: z.string(),
          items: z.array(z.string()),
        }),
      ),
    })
    .strict();

export type LimitationsResponse = z.infer<typeof limitationsResponseSchema>;
