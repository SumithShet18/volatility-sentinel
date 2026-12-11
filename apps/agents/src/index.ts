import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import pino from 'pino';
import { Pool } from 'pg';
import {
  claimInvestigationRequest,
  createToolDatabase,
  finishInvestigationRequest,
  readAlertSignal,
} from '@volsentry/agents-core';
import { loadConfig } from '@volsentry/config';
import {
  buildDlqEnvelope,
  decodeMessage,
  dlqTopic,
  inputTopic,
  topicNames,
} from '@volsentry/messaging';
import { alertEventSchema } from '@volsentry/schemas';
import { createAgentsKafka, keepConsumerAlive } from './kafka.js';
import { createAgentsMetrics } from './metrics.js';
import { createInvestigationRunner } from './runner.js';
import { createTelegramNotifier } from './telegram.js';

const config = loadConfig({
  path:
    process.env.CONFIG_PATH ??
    fileURLToPath(new URL('../../../config/default.yaml', import.meta.url)),
});
const logger = pino({ level: config.app.logLevel });
const replay = config.runtime.replayMode;
const names = topicNames(config, replay);
const alertsTopic = inputTopic(config, 'alerts', replay);
const metrics = createAgentsMetrics();

if (!config.database.readOnlyUrl) {
  throw new Error(
    'DATABASE_READONLY_URL is required: agent tools must use the SELECT-only role (npm run db:readonly-role).',
  );
}

const pool = new Pool({ connectionString: config.database.url });
const toolDb = createToolDatabase({
  connectionString: config.database.readOnlyUrl,
  statementTimeoutMs: config.agents.tools.statementTimeoutMs,
  applicationName: 'volsentry-agents-tools',
});
await toolDb.verify();

const saver = PostgresSaver.fromConnString(config.database.url);
await saver.setup();

const kafka = await createAgentsKafka(
  config,
  replay ? `${config.kafka.consumerGroups.agents}-replay` : config.kafka.consumerGroups.agents,
  alertsTopic,
  replay,
);

const telegram = createTelegramNotifier({ config: config.telegram });
const runner = createInvestigationRunner({
  config,
  db: pool,
  toolDb,
  publishEvent: async (event) => {
    await kafka.producer.send({
      topic: names.investigationEvents,
      messages: [
        {
          key: event.investigationId,
          // The stored event carries the global event id, which the API uses
          // as the SSE resume cursor.
          value: JSON.stringify(event),
        },
      ],
    });
  },
  publish: async (report) => {
    await kafka.producer.send({
      topic: names.investigations,
      messages: [{ key: report.investigationId, value: JSON.stringify(report) }],
    });
  },
  notify: async (report) => {
    try {
      await telegram.notify(report);
    } catch (error) {
      logger.warn({ error: (error as Error).message }, 'telegram delivery failed');
    }
  },
  metrics,
  checkpointer: saver,
  logger,
});

const status = {
  running: false,
  lastAlertAt: null as number | null,
  lastReportAt: null as number | null,
  lastError: null as string | null,
  manual: { claimed: 0, completed: 0, failed: 0 },
};

async function routeToDlq(
  topic: string,
  partition: number,
  offset: string,
  raw: string,
  reason: string,
): Promise<void> {
  const envelope = buildDlqEnvelope({
    topic,
    partition,
    offset,
    error: reason,
    payload: raw.slice(0, 100_000),
  });
  await kafka.producer.send({
    topic: dlqTopic(config, topic),
    messages: [{ key: 'invalid', value: JSON.stringify(envelope) }],
  });
  logger.warn({ topic, partition, offset, reason }, 'message routed to DLQ');
}

await kafka.consumer.run({
  autoCommit: false,
  eachMessage: async ({ topic, partition, message, heartbeat }) => {
    const raw = message.value?.toString('utf8') ?? '';
    const offset = message.offset;
    const commit = () =>
      kafka.consumer.commitOffsets([{ topic, partition, offset: String(Number(offset) + 1) }]);
    const stopHeartbeat = keepConsumerAlive(heartbeat, (error) =>
      logger.warn(
        { error: error instanceof Error ? error.message : String(error) },
        'consumer heartbeat failed',
      ),
    );

    try {
      const decoded = decodeMessage(message.value ?? Buffer.from(''), alertEventSchema);
      if (!decoded.ok) {
        await routeToDlq(topic, partition, offset, raw, decoded.error);
        await commit();
        return;
      }

      const alert = decoded.value;
      status.lastAlertAt = Date.now();
      try {
        const report = await runner.run({
          alert: {
            alertId: alert.alertId,
            alertType: alert.type,
            symbol: alert.symbol,
            tier: alert.tier,
            ts: alert.ts,
            episodeStart: alert.episodeStart,
            z: alert.z,
          },
          source: alert.source,
          trigger: 'alert',
        });
        status.lastReportAt = Date.now();
        logger.info(
          {
            investigationId: report.investigationId,
            symbol: report.symbol,
            risk: report.risk.level,
            degradedFlags: report.degradedFlags,
          },
          'investigation persisted',
        );
      } catch (error) {
        status.lastError = error instanceof Error ? error.message : String(error);
        logger.error({ error: status.lastError, alertId: alert.alertId }, 'investigation failed');
      } finally {
        await commit();
      }
    } finally {
      stopHeartbeat();
    }
  },
});
status.running = true;

let manualBusy = false;
async function processManualOnce(): Promise<void> {
  if (manualBusy) return;
  manualBusy = true;
  try {
    const request = await claimInvestigationRequest(pool);
    if (request === null) return;
    status.manual.claimed += 1;
    try {
      const loaded = await readAlertSignal(pool, request.alertId, request.alertType);
      if (loaded === null) throw new Error(`alert ${request.alertId} not found`);
      const report = await runner.run({
        alert: loaded.alert,
        source: loaded.source,
        trigger: 'manual',
        investigationId: `${request.alertId}:manual:${request.requestId}`,
      });
      await finishInvestigationRequest(pool, request.requestId, 'completed');
      status.manual.completed += 1;
      status.lastReportAt = Date.now();
      logger.info(
        { investigationId: report.investigationId, requestedBy: request.requestedBy },
        'manual investigation persisted',
      );
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      status.lastError = detail;
      status.manual.failed += 1;
      await finishInvestigationRequest(pool, request.requestId, 'failed', detail);
      logger.error({ error: detail, requestId: request.requestId }, 'manual investigation failed');
    }
  } finally {
    manualBusy = false;
  }
}

const manualTimer = setInterval(() => {
  void processManualOnce();
}, config.agents.service.manualPollMs);

const app = Fastify({ loggerInstance: logger });
app.get('/healthz', async () => ({
  status: status.running ? 'ok' : 'degraded',
  source: replay ? 'replay' : 'live',
  alertsTopic,
  investigationsTopic: names.investigations,
  telegram: telegram.enabled,
  lastAlertAgeMs: status.lastAlertAt === null ? null : Date.now() - status.lastAlertAt,
  lastReportAgeMs: status.lastReportAt === null ? null : Date.now() - status.lastReportAt,
  manual: status.manual,
  lastError: status.lastError,
}));
app.get('/readyz', async (_request, reply) => {
  if (!status.running) {
    return reply.code(503).send({ status: 'not_ready', reason: 'consumer not running' });
  }
  return { status: 'ready' };
});
app.get('/metrics', async (_request, reply) => {
  reply.header('content-type', metrics.registry.contentType);
  return metrics.registry.metrics();
});

await app.listen({ port: config.services.agentsPort, host: '0.0.0.0' });
logger.info(
  {
    port: config.services.agentsPort,
    alertsTopic,
    investigationsTopic: names.investigations,
    replay,
    telegram: telegram.enabled,
  },
  'agents started',
);

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  status.running = false;
  logger.info({ signal }, 'agents shutting down');
  clearInterval(manualTimer);
  await app.close();
  await kafka.disconnect();
  await saver.end().catch(() => undefined);
  await toolDb.close();
  await pool.end();
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void shutdown(signal).finally(() => process.exit(0));
  });
}
