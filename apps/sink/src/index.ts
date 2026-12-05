import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import type { EachBatchPayload } from 'kafkajs';
import pino from 'pino';
import { Pool } from 'pg';
import { configVersion, loadConfig } from '@volsentry/config';
import { buildDlqEnvelope, decodeMessage, dlqTopic, topicNames } from '@volsentry/messaging';
import {
  alertEventSchema,
  klineSchema,
  volatilityRowSchema,
  type AlertEvent,
  type Kline,
  type VolatilityRow,
} from '@volsentry/schemas';
import { createSinkConsumer } from './kafka.js';
import { createSinkMetrics } from './metrics.js';
import { runMigrations } from './migrations.js';
import {
  ALERT_INSERT,
  DETECTOR_CONFIG_INSERT,
  EPISODE_UPSERT,
  alertParams,
  candleBulkInsert,
  episodeParams,
  volatilityBulkInsert,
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
  [names.klines, names.volatility, names.alerts],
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

async function writeCandleBatch(candles: readonly Kline[]): Promise<void> {
  if (candles.length === 0) return;
  for (let start = 0; start < candles.length; start += 1000) {
    const { text, values } = candleBulkInsert(
      candles.slice(start, start + 1000),
      replay ? 'replay' : 'live',
    );
    await pool.query(text, values);
  }
  metrics.candles.inc(candles.length);
}

async function writeVolatilityBatch(rows: readonly VolatilityRow[]): Promise<void> {
  if (rows.length === 0) return;
  for (let start = 0; start < rows.length; start += 1000) {
    const { text, values } = volatilityBulkInsert(rows.slice(start, start + 1000));
    await pool.query(text, values);
  }
  metrics.volatility.inc(rows.length);
}

async function writeAlertBatch(alerts: readonly AlertEvent[]): Promise<void> {
  if (alerts.length === 0) return;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (const alert of alerts) {
      await client.query(ALERT_INSERT, alertParams(alert));
      await client.query(EPISODE_UPSERT, episodeParams(alert));
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  for (const alert of alerts) metrics.alerts.inc({ type: alert.type });
}

async function handleBatch({
  batch,
  isRunning,
  isStale,
  heartbeat,
  resolveOffset,
}: EachBatchPayload): Promise<void> {
  if (!isRunning() || isStale()) return;

  const { topic, partition, messages } = batch;
  const candles: Kline[] = [];
  const rows: VolatilityRow[] = [];
  const alerts: AlertEvent[] = [];

  for (const message of messages) {
    const raw = message.value?.toString('utf8') ?? '';
    if (topic === names.klines) {
      const decoded = decodeMessage(message.value ?? Buffer.from(''), klineSchema);
      if (!decoded.ok) {
        await routeToDlq(topic, partition, message.offset, raw, decoded.error);
        continue;
      }
      if (decoded.value.isClosed) candles.push(decoded.value);
    } else if (topic === names.volatility) {
      const decoded = decodeMessage(message.value ?? Buffer.from(''), volatilityRowSchema);
      if (!decoded.ok) {
        await routeToDlq(topic, partition, message.offset, raw, decoded.error);
        continue;
      }
      rows.push(decoded.value);
    } else {
      const decoded = decodeMessage(message.value ?? Buffer.from(''), alertEventSchema);
      if (!decoded.ok) {
        await routeToDlq(topic, partition, message.offset, raw, decoded.error);
        continue;
      }
      alerts.push(decoded.value);
    }
  }

  try {
    await writeCandleBatch(candles);
    await writeVolatilityBatch(rows);
    await writeAlertBatch(alerts);
  } catch (error) {
    metrics.dbErrors.inc();
    logger.error(
      { topic, partition, messages: messages.length, err: (error as Error).message },
      'batch write failed',
    );
    throw error;
  }

  const last = messages.at(-1);
  if (!last) return;

  resolveOffset(last.offset);
  await heartbeat();
  status.lastWriteAt = Date.now();
  await kafka.consumer.commitOffsets([
    { topic, partition, offset: String(Number(last.offset) + 1) },
  ]);
}

await kafka.consumer.run({
  autoCommit: false,
  eachBatchAutoResolve: false,
  eachBatch: handleBatch,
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
