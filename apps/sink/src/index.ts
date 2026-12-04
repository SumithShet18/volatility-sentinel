import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import pino from 'pino';
import { Pool } from 'pg';
import { configVersion, loadConfig } from '@volsentry/config';
import { buildDlqEnvelope, decodeMessage, dlqTopic, topicNames } from '@volsentry/messaging';
import {
  alertEventSchema,
  volatilityRowSchema,
  type AlertEvent,
  type VolatilityRow,
} from '@volsentry/schemas';
import { createSinkConsumer } from './kafka.js';
import { createSinkMetrics } from './metrics.js';
import { runMigrations } from './migrations.js';
import {
  ALERT_INSERT,
  DETECTOR_CONFIG_INSERT,
  EPISODE_UPSERT,
  VOLATILITY_UPSERT,
  alertParams,
  episodeParams,
  volatilityParams,
} from './queries.js';

const config = loadConfig({
  path:
    process.env.CONFIG_PATH ??
    fileURLToPath(new URL('../../../config/default.yaml', import.meta.url)),
});
const logger = pino({ level: config.app.logLevel });
const replay = config.runtime.replayMode;
const names = topicNames(config, replay);
const metrics = createSinkMetrics();
const pool = new Pool({ connectionString: config.database.url });

const applied = await runMigrations(pool);
logger.info({ applied }, 'database migrations applied');
await pool.query(DETECTOR_CONFIG_INSERT, [
  configVersion(config.detector),
  JSON.stringify(config.detector),
]);

const kafka = await createSinkConsumer(
  config,
  replay ? `${config.kafka.consumerGroups.sink}-replay` : config.kafka.consumerGroups.sink,
  [names.volatility, names.alerts],
  replay,
);

const status = {
  running: false,
  lastWriteAt: null as number | null,
};

async function routeToDlq(
  topic: string,
  partition: number,
  offset: string,
  raw: string,
  reason: string,
): Promise<void> {
  const envelope = buildDlqEnvelope({ topic, partition, offset, error: reason, payload: raw });
  await kafka.producer.send({
    topic: dlqTopic(config, topic),
    messages: [{ key: 'invalid', value: JSON.stringify(envelope) }],
  });
  logger.warn({ topic, partition, offset, reason }, 'message routed to DLQ');
  metrics.invalid.inc();
}

async function writeVolatility(row: VolatilityRow): Promise<void> {
  await pool.query(VOLATILITY_UPSERT, volatilityParams(row));
  metrics.volatility.inc();
}

async function writeAlert(alert: AlertEvent): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(ALERT_INSERT, alertParams(alert));
    await client.query(EPISODE_UPSERT, episodeParams(alert));
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  metrics.alerts.inc({ type: alert.type });
}

await kafka.consumer.run({
  autoCommit: false,
  eachMessage: async ({ topic, partition, message }) => {
    const raw = message.value?.toString('utf8') ?? '';
    const offset = message.offset;
    const commit = () =>
      kafka.consumer.commitOffsets([{ topic, partition, offset: String(Number(offset) + 1) }]);

    if (topic === names.volatility) {
      const decoded = decodeMessage(message.value ?? Buffer.from(''), volatilityRowSchema);
      if (!decoded.ok) {
        await routeToDlq(topic, partition, offset, raw, decoded.error);
        await commit();
        return;
      }
      try {
        await writeVolatility(decoded.value);
      } catch (error) {
        metrics.dbErrors.inc();
        logger.error(
          { topic, partition, offset, err: (error as Error).message },
          'volatility write failed',
        );
        throw error;
      }
    } else {
      const decoded = decodeMessage(message.value ?? Buffer.from(''), alertEventSchema);
      if (!decoded.ok) {
        await routeToDlq(topic, partition, offset, raw, decoded.error);
        await commit();
        return;
      }
      try {
        await writeAlert(decoded.value);
      } catch (error) {
        metrics.dbErrors.inc();
        logger.error(
          { topic, partition, offset, err: (error as Error).message },
          'alert write failed',
        );
        throw error;
      }
    }

    status.lastWriteAt = Date.now();
    await commit();
  },
});
status.running = true;

const app = Fastify({ loggerInstance: logger });
app.get('/healthz', async () => {
  let database = 'ok';
  try {
    await pool.query('SELECT 1');
  } catch {
    database = 'unavailable';
  }
  return {
    status: status.running && database === 'ok' ? 'ok' : 'degraded',
    database,
    replay,
    lastWriteAgeMs: status.lastWriteAt === null ? null : Date.now() - status.lastWriteAt,
  };
});
app.get('/readyz', async (_request, reply) => {
  try {
    await pool.query('SELECT 1');
  } catch {
    return reply.code(503).send({ status: 'not_ready', reason: 'database unavailable' });
  }
  if (!status.running) {
    return reply.code(503).send({ status: 'not_ready', reason: 'consumer not running' });
  }
  return { status: 'ready' };
});
app.get('/metrics', async (_request, reply) => {
  reply.header('content-type', metrics.registry.contentType);
  return metrics.registry.metrics();
});

await app.listen({ port: config.services.sinkPort, host: '0.0.0.0' });
logger.info({ port: config.services.sinkPort }, 'sink started');

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'sink shutting down');
  status.running = false;
  await app.close();
  await kafka.disconnect();
  await pool.end();
}

process.once('SIGINT', () => {
  void shutdown('SIGINT');
});
process.once('SIGTERM', () => {
  void shutdown('SIGTERM');
});
