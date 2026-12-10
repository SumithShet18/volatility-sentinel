import { randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import swagger from '@fastify/swagger';
import Fastify, { type FastifyReply } from 'fastify';
import type { Logger } from 'pino';
import { z } from 'zod';
import { configVersion, type AppConfig } from '@volsentry/config';
import {
  alertsResponseSchema,
  candlesResponseSchema,
  configResponseSchema,
  episodesResponseSchema,
  healthResponseSchema,
  investigationEventsResponseSchema,
  investigationResponseSchema,
  investigationsResponseSchema,
  liveResponseSchema,
  limitationsResponseSchema,
  pipelineResponseSchema,
  runningInvestigationsResponseSchema,
  symbolSchema,
  thresholdsResponseSchema,
  volatilityResponseSchema,
  investigationRequestSchema,
  type Symbol,
} from '@volsentry/schemas';
import { docsHtml } from './docs.js';
import { readLimitations } from './limitations.js';
import { createApiMetrics } from './metrics.js';
import type { PipelineMonitor } from './pipeline.js';
import {
  decideProposal,
  findAlertById,
  findProposal,
  pingDatabase,
  queueInvestigationRequest,
  readAlerts,
  readCandles,
  readEpisodes,
  readFreshness,
  readInvestigation,
  readInvestigationEvents,
  readInvestigationEventsAfter,
  readInvestigations,
  readLatestVolatility,
  readProposals,
  readRecentAlerts,
  readRunningInvestigations,
  readVolatility,
  type Queryable,
} from './queries.js';
import {
  acceptedResponseSchema,
  alertsQuerySchema,
  candlesQuerySchema,
  decisionBodySchema,
  episodesQuerySchema,
  investigationParamsSchema,
  investigationsQuerySchema,
  liveQuerySchema,
  manualInvestigationBodySchema,
  manualInvestigationResponseSchema,
  proposalParamsSchema,
  proposalResponseSchema,
  proposalsQuerySchema,
  streamQuerySchema,
  volatilityQuerySchema,
} from './schemas.js';
import type { StreamChannel, StreamHub } from './stream.js';

export interface AppDependencies {
  config: AppConfig;
  db: Queryable;
  stream: StreamHub;
  pipeline: PipelineMonitor;
  logger?: Logger;
  webDist?: string | null;
}

const STREAM_CHANNELS: readonly StreamChannel[] = [
  'volatility',
  'alerts',
  'investigations',
  'investigation-events',
];

const errorSchema = z.object({ error: z.string() }).strict();

/**
 * A run that has not written a `completed` event for this long is no longer
 * shown as running. The window is generous enough for a slow model call and
 * short enough that a crashed run does not stay on the list forever.
 */
const RUNNING_INVESTIGATION_STALE_MS = 10 * 60_000;

function inputSchema(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, { target: 'draft-7', io: 'input' }) as Record<string, unknown>;
}

function outputSchema(schema: z.ZodType): Record<string, unknown> {
  return z.toJSONSchema(schema, { target: 'draft-7', io: 'output' }) as Record<string, unknown>;
}

function asSymbols(value: string | undefined, fallback: readonly Symbol[]): Symbol[] {
  if (!value) return [...fallback];
  const parsed = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => symbolSchema.parse(item));
  return [...new Set(parsed)];
}

function asDate(value: string | undefined): Date | null {
  return value ? new Date(value) : null;
}

function asChannels(value: string | undefined): Set<StreamChannel> {
  if (!value) return new Set(STREAM_CHANNELS);
  const requested = value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  const invalid = requested.filter(
    (item): item is string => !STREAM_CHANNELS.includes(item as StreamChannel),
  );
  if (invalid.length > 0) throw new Error(`Unknown stream channel(s): ${invalid.join(', ')}`);
  return new Set(requested as StreamChannel[]);
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Reads the `Last-Event-ID` header the browser sends when it reconnects. A
 * value that is not a number is ignored: the client then starts from the live
 * feed and refetches the timeline.
 */
function parseLastEventId(header: string | string[] | undefined): number | null {
  const value = Array.isArray(header) ? header[0] : header;
  if (!value) return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) return null;
  return parsed;
}

/**
 * Describes how the agent layer is answering right now, without exposing a
 * key. A replay run uses recorded answers, a configured provider key means a
 * live model, and no key means the deterministic rule-based fallback.
 */
function llmMode(config: AppConfig): { mode: 'live' | 'recorded' | 'stub'; model?: string } {
  if (config.runtime.replayMode) return { mode: 'recorded' };
  const primary = config.agents.primaryProvider;
  const key =
    primary === 'gemini'
      ? config.agents.secrets.geminiApiKey
      : config.agents.secrets.openrouterApiKey;
  if (!key) return { mode: 'stub' };
  return { mode: 'live', model: config.agents.models[primary] };
}

export async function buildApp(deps: AppDependencies) {
  const { config, db, stream, pipeline } = deps;
  const metrics = createApiMetrics();
  const app = Fastify({
    loggerInstance: deps.logger,
    trustProxy: false,
  });

  await app.register(cors, { origin: config.api.corsOrigins });
  await app.register(rateLimit, {
    max: config.api.rateLimit.max,
    timeWindow: config.api.rateLimit.windowMs,
  });
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'Volatility Sentinel API',
        version: '1.0.0',
        description:
          'Read-only market and detector data, live SSE streams and admin actions for Volatility Sentinel.',
      },
      tags: [
        { name: 'read', description: 'Market, detector, alert and investigation reads' },
        { name: 'stream', description: 'Server-sent events' },
        { name: 'admin', description: 'Bearer-token protected actions' },
      ],
    },
  });

  app.addHook('onResponse', async (request, reply) => {
    metrics.requests.inc({
      method: request.method,
      route: request.routeOptions.url ?? 'unknown',
      status: String(reply.statusCode),
    });
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof z.ZodError) {
      return reply.code(400).send({ error: 'validation_error', issues: error.issues });
    }
    const statusCode = (error as { statusCode?: number }).statusCode;
    const status = statusCode && statusCode < 500 ? statusCode : 500;
    if (status === 500) request.log.error({ err: error }, 'request failed');
    return reply
      .code(status)
      .send({ error: status === 500 ? 'internal_error' : (error as Error).message });
  });

  app.get(
    '/healthz',
    {
      schema: {
        tags: ['read'],
        summary: 'API, database and Kafka stream health',
        response: { 200: outputSchema(healthResponseSchema) },
      },
    },
    async () => {
      const database = await pingDatabase(db);
      const stats = stream.stats();
      return {
        status: database.status === 'ok' && stats.kafka === 'ok' ? 'ok' : 'degraded',
        replay: config.runtime.replayMode,
        database: database.status,
        kafka: stats.kafka,
        sseClients: stats.clients,
      };
    },
  );

  app.get('/readyz', async (_request, reply) => {
    const database = await pingDatabase(db);
    if (database.status !== 'ok') {
      return reply.code(503).send({ status: 'not_ready', reason: 'database unavailable' });
    }
    return { status: 'ready', kafka: stream.stats().kafka };
  });

  app.get('/metrics', async (_request, reply) => {
    reply.header('content-type', metrics.registry.contentType);
    return metrics.registry.metrics();
  });

  app.get('/openapi.json', async () => app.swagger());
  app.get('/docs', async (_request, reply) => {
    reply.type('text/html; charset=utf-8').send(docsHtml);
  });

  app.get(
    '/api/config',
    {
      schema: {
        tags: ['read'],
        summary: 'Public configuration and detector version',
        response: { 200: outputSchema(configResponseSchema) },
      },
    },
    async () => ({
      app: {
        name: config.app.name,
        env: config.app.env,
        version: config.app.version,
        commit: config.app.commit,
        repositoryUrl: config.app.repositoryUrl,
      },
      symbols: config.binance.symbols,
      replay: config.runtime.replayMode,
      configVersion: configVersion(config.detector),
      detector: { ...config.detector },
      llm: llmMode(config),
      news: { provider: config.agents.news.provider },
      features: {
        replay: config.features.replay,
        evaluation: config.features.evaluation,
      },
      risk: {
        weights: config.agents.tools.risk.weights,
        bands: config.agents.tools.risk.bands,
      },
    }),
  );

  app.get(
    '/api/limitations',
    {
      schema: {
        tags: ['read'],
        summary: 'Known limitations, read from the project documentation',
        response: { 200: outputSchema(limitationsResponseSchema) },
      },
    },
    async () => ({ limitations: readLimitations() }),
  );

  app.get(
    '/api/pipeline',
    {
      schema: {
        tags: ['read'],
        summary: 'Kafka broker state, consumer lag, service health and data freshness',
        response: { 200: outputSchema(pipelineResponseSchema) },
      },
    },
    async () => {
      const snapshot = await pipeline.snapshot();
      const database = await pingDatabase(db);
      let freshness: Awaited<ReturnType<typeof readFreshness>> = [];
      if (database.status === 'ok') {
        try {
          freshness = await readFreshness(db, config.binance.symbols);
        } catch {
          freshness = [];
        }
      }
      return {
        ...snapshot,
        generatedAt: new Date().toISOString(),
        database,
        freshness,
      };
    },
  );

  app.get(
    '/api/live',
    {
      schema: {
        tags: ['read'],
        summary: 'Latest volatility row and recent alerts per symbol',
        querystring: inputSchema(liveQuerySchema),
        response: { 200: outputSchema(liveResponseSchema) },
      },
    },
    async (request) => {
      const query = liveQuerySchema.parse(request.query);
      const symbols = asSymbols(query.symbols, config.binance.symbols);
      const [latest, alerts] = await Promise.all([
        readLatestVolatility(db, symbols),
        readRecentAlerts(db, symbols, 12),
      ]);
      return { serverTime: new Date().toISOString(), symbols, latest, alerts };
    },
  );

  app.get(
    '/api/volatility',
    {
      schema: {
        tags: ['read'],
        summary: 'Realized-volatility series, optionally bucketed',
        querystring: inputSchema(volatilityQuerySchema),
        response: { 200: outputSchema(volatilityResponseSchema) },
      },
    },
    async (request) => {
      const query = volatilityQuerySchema.parse(request.query);
      const rows = await readVolatility(
        db,
        {
          symbols: query.symbols ? asSymbols(query.symbols, []) : null,
          from: asDate(query.from),
          to: asDate(query.to),
          source: query.source ?? null,
        },
        query.bucket,
        query.limit,
      );
      return { bucketMinutes: query.bucket, rows };
    },
  );

  app.get(
    '/api/candles',
    {
      schema: {
        tags: ['read'],
        summary: 'Closed one-minute candles for one symbol',
        querystring: inputSchema(candlesQuerySchema),
        response: { 200: outputSchema(candlesResponseSchema) },
      },
    },
    async (request) => {
      const query = candlesQuerySchema.parse(request.query);
      const rows = await readCandles(db, {
        symbol: query.symbol,
        from: asDate(query.from),
        to: asDate(query.to),
        source: query.source ?? null,
        limit: query.limit,
      });
      return { symbol: query.symbol, rows };
    },
  );

  app.get(
    '/api/alerts',
    {
      schema: {
        tags: ['read'],
        summary: 'Episode alerts with filters and pagination',
        querystring: inputSchema(alertsQuerySchema),
        response: { 200: outputSchema(alertsResponseSchema) },
      },
    },
    async (request) => {
      const query = alertsQuerySchema.parse(request.query);
      const { total, rows } = await readAlerts(db, {
        symbols: query.symbols ? asSymbols(query.symbols, []) : null,
        type: query.type,
        from: asDate(query.from),
        to: asDate(query.to),
        source: query.source ?? null,
        limit: query.limit,
        offset: query.offset,
      });
      return { total, limit: query.limit, offset: query.offset, rows };
    },
  );

  app.get(
    '/api/episodes',
    {
      schema: {
        tags: ['read'],
        summary: 'Volatility episodes with filters and pagination',
        querystring: inputSchema(episodesQuerySchema),
        response: { 200: outputSchema(episodesResponseSchema) },
      },
    },
    async (request) => {
      const query = episodesQuerySchema.parse(request.query);
      const { total, rows } = await readEpisodes(db, {
        symbols: query.symbols ? asSymbols(query.symbols, []) : null,
        from: asDate(query.from),
        to: asDate(query.to),
        source: query.source ?? null,
        limit: query.limit,
        offset: query.offset,
      });
      return { total, limit: query.limit, offset: query.offset, rows };
    },
  );

  app.get(
    '/api/investigations',
    {
      schema: {
        tags: ['read'],
        summary: 'Investigation reports, newest first',
        querystring: inputSchema(investigationsQuerySchema),
        response: { 200: outputSchema(investigationsResponseSchema) },
      },
    },
    async (request) => {
      const query = investigationsQuerySchema.parse(request.query);
      const { total, rows } = await readInvestigations(db, {
        symbols: query.symbols ? asSymbols(query.symbols, []) : null,
        limit: query.limit,
        offset: query.offset,
      });
      return { total, limit: query.limit, offset: query.offset, rows };
    },
  );

  app.get(
    '/api/investigations/:id',
    {
      schema: {
        tags: ['read'],
        summary: 'One investigation report with route, trace, findings and groundedness',
        params: inputSchema(investigationParamsSchema),
        response: {
          200: outputSchema(investigationResponseSchema),
          404: outputSchema(errorSchema),
        },
      },
    },
    async (request, reply) => {
      const { id } = investigationParamsSchema.parse(request.params);
      const report = await readInvestigation(db, id);
      if (!report) return reply.code(404).send({ error: 'not_found' });
      return report;
    },
  );

  app.get(
    '/api/investigations/running',
    {
      schema: {
        tags: ['read'],
        summary: 'The investigations that have started and have not finished',
        response: { 200: outputSchema(runningInvestigationsResponseSchema) },
      },
    },
    async () => {
      const rows = await readRunningInvestigations(db, RUNNING_INVESTIGATION_STALE_MS);
      return { rows };
    },
  );

  app.get(
    '/api/investigations/:id/events',
    {
      schema: {
        tags: ['read'],
        summary: 'The live progress events of one investigation',
        params: inputSchema(investigationParamsSchema),
        response: {
          200: outputSchema(investigationEventsResponseSchema),
          404: outputSchema(errorSchema),
        },
      },
    },
    async (request, reply) => {
      const { id } = investigationParamsSchema.parse(request.params);
      const events = await readInvestigationEvents(db, id);
      if (events.length === 0) {
        // The run may predate the event store; the report may still exist.
        const report = await readInvestigation(db, id);
        if (!report) return reply.code(404).send({ error: 'not_found' });
      }
      return { investigationId: id, events };
    },
  );

  app.get(
    '/api/thresholds',
    {
      schema: {
        tags: ['read'],
        summary: 'Current detector thresholds and threshold proposals',
        querystring: inputSchema(proposalsQuerySchema),
        response: { 200: outputSchema(thresholdsResponseSchema) },
      },
    },
    async (request) => {
      const query = proposalsQuerySchema.parse(request.query);
      const proposals = await readProposals(db, { status: query.status, limit: query.limit });
      return {
        configVersion: configVersion(config.detector),
        detector: {
          elevatedZ: config.detector.elevatedZ,
          highZ: config.detector.highZ,
          exitZ: config.detector.exitZ,
          cooldownMinutes: config.detector.cooldownMinutes,
          baselineWindowMinutes: config.detector.baselineWindowMinutes,
          baselineGridMinutes: config.detector.baselineGridMinutes,
          baselinePoints: config.detector.baselinePoints,
          minBaselinePoints: config.detector.minBaselinePoints,
          ewmaLambda: config.detector.ewmaLambda,
        },
        proposals,
      };
    },
  );

  app.get(
    '/api/stream',
    {
      schema: {
        tags: ['stream'],
        summary: 'Server-sent events for volatility rows, alerts and investigations',
        querystring: inputSchema(streamQuerySchema),
      },
      config: { rateLimit: { max: 20, timeWindow: config.api.rateLimit.windowMs } },
    },
    async (request, reply) => {
      let channels: Set<StreamChannel>;
      let symbols: Set<string> | null;
      try {
        const query = streamQuerySchema.parse(request.query);
        channels = asChannels(query.channels);
        symbols = query.symbols ? new Set(asSymbols(query.symbols, [])) : null;
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }

      reply.hijack();
      reply.raw.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      });

      const id = randomUUID();
      const lastEventId = parseLastEventId(request.headers['last-event-id']);
      const cleanup = stream.addClient({
        id,
        channels,
        symbols,
        lastEventId,
        write: (chunk) => reply.raw.write(chunk),
        end: () => reply.raw.end(),
        closed: () => reply.raw.writableEnded || reply.raw.destroyed,
      });

      reply.raw.write(
        `retry: 3000\n\nevent: ready\ndata: ${JSON.stringify({
          clientId: id,
          channels: [...channels],
          symbols: symbols ? [...symbols] : null,
        })}\n\n`,
      );

      // A client that reconnects with `Last-Event-ID` gets the events it
      // missed, read from the same store the live frames come from.
      if (lastEventId !== null && channels.has('investigation-events')) {
        try {
          const missed = await readInvestigationEventsAfter(db, lastEventId);
          for (const { eventId, event } of missed) {
            if (symbols && !symbols.has(event.symbol)) continue;
            reply.raw.write(
              `event: investigation-events\nid: ${eventId}\ndata: ${JSON.stringify(event)}\n\n`,
            );
          }
        } catch {
          // A missed event is not fatal: the client refetches the timeline.
        }
      }

      const close = () => {
        cleanup();
        if (!reply.raw.writableEnded) reply.raw.end();
      };
      request.raw.once('close', close);
      return reply;
    },
  );

  await app.register(
    async (admin) => {
      admin.addHook('onRequest', async (_request, reply) => {
        if (!config.api.adminToken) {
          return reply
            .code(503)
            .send({ error: 'admin_token_not_configured', detail: 'Set ADMIN_API_TOKEN.' });
        }
        const header = _request.headers.authorization ?? '';
        const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
        if (!token || !safeEqual(token, config.api.adminToken)) {
          return reply.code(401).send({ error: 'unauthorized' });
        }
        return undefined;
      });

      const adminLimits = {
        rateLimit: { max: 10, timeWindow: config.api.rateLimit.windowMs },
      };

      const decide = async (
        id: string,
        status: 'approved' | 'rejected',
        decidedBy: string,
        reply: FastifyReply,
      ) => {
        const updated = await decideProposal(db, id, status, decidedBy);
        if (updated) return updated;
        const existing = await findProposal(db, id);
        if (!existing) return reply.code(404).send({ error: 'not_found' });
        return reply.code(409).send({ error: 'already_decided', proposal: existing });
      };

      admin.post(
        '/threshold-proposals/:id/approve',
        {
          schema: {
            tags: ['admin'],
            summary: 'Approve a threshold proposal (records the decision; does not apply it)',
            params: inputSchema(proposalParamsSchema),
            body: inputSchema(decisionBodySchema),
            response: { 200: outputSchema(proposalResponseSchema) },
          },
          config: adminLimits,
        },
        async (request, reply) => {
          const { id } = proposalParamsSchema.parse(request.params);
          const body = decisionBodySchema.parse(request.body ?? {});
          return decide(id, 'approved', body.decidedBy, reply);
        },
      );

      admin.post(
        '/threshold-proposals/:id/reject',
        {
          schema: {
            tags: ['admin'],
            summary: 'Reject a threshold proposal',
            params: inputSchema(proposalParamsSchema),
            body: inputSchema(decisionBodySchema),
            response: { 200: outputSchema(proposalResponseSchema) },
          },
          config: adminLimits,
        },
        async (request, reply) => {
          const { id } = proposalParamsSchema.parse(request.params);
          const body = decisionBodySchema.parse(request.body ?? {});
          return decide(id, 'rejected', body.decidedBy, reply);
        },
      );

      admin.post(
        '/investigations',
        {
          schema: {
            tags: ['admin'],
            summary: 'Queue a manual investigation for a stored alert',
            body: inputSchema(manualInvestigationBodySchema),
            response: {
              202: outputSchema(manualInvestigationResponseSchema),
              404: outputSchema(errorSchema),
            },
          },
          config: adminLimits,
        },
        async (request, reply) => {
          const body = manualInvestigationBodySchema.parse(request.body ?? {});
          const alert = await findAlertById(db, body.alertId);
          if (alert === null) {
            return reply.code(404).send({ error: 'alert_not_found' });
          }

          const queued = investigationRequestSchema.parse({
            requestId: randomUUID(),
            alertId: alert.alertId,
            alertType: alert.type,
            symbol: alert.symbol,
            requestedBy: body.requestedBy,
            requestedAt: new Date().toISOString(),
            trigger: 'manual',
            source: alert.source,
          });
          await queueInvestigationRequest(db, queued);

          return reply.code(202).send(queued);
        },
      );

      admin.post(
        '/replay',
        {
          schema: {
            tags: ['admin'],
            summary: 'Run a historical replay (requires the replay runner, P4)',
            body: inputSchema(
              z
                .object({
                  from: z.string().min(1),
                  to: z.string().min(1),
                  symbols: z.array(symbolSchema).min(1).optional(),
                })
                .strict(),
            ),
            response: { 501: outputSchema(acceptedResponseSchema) },
          },
          config: adminLimits,
        },
        async (_request, reply) =>
          reply.code(501).send({
            status: 'not_implemented',
            detail: 'API-triggered replays are added with the evaluation runner in P4.',
          }),
      );
    },
    { prefix: '/api/admin' },
  );

  if (deps.webDist && existsSync(join(deps.webDist, 'index.html'))) {
    await app.register(fastifyStatic, {
      root: deps.webDist,
      prefix: '/',
      wildcard: true,
      index: ['index.html'],
    });
    app.setNotFoundHandler((request, reply) => {
      const url = request.raw.url ?? '';
      // Everything that is not the single-page app keeps its own 404 shape.
      const apiPaths = ['/api', '/docs', '/openapi', '/healthz', '/readyz', '/metrics'];
      if (apiPaths.some((prefix) => url.startsWith(prefix))) {
        return reply.code(404).send({ error: 'not_found' });
      }
      return reply.sendFile('index.html');
    });
  }

  await app.ready();
  return app;
}
