import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import pino from 'pino';
import { configVersion, loadConfig } from '@volsentry/config';
import { DetectorEngine } from '@volsentry/detector';
import {
  buildDlqEnvelope,
  decodeMessage,
  dlqTopic,
  inputTopic,
  topicNames,
} from '@volsentry/messaging';
import {
  alertEventSchema,
  klineSchema,
  volatilityRowSchema,
  type Source,
} from '@volsentry/schemas';
import { buildAlertEvents, buildVolatilityRow, measureLatency } from './events.js';
import { createProcessorKafka } from './kafka.js';
import { createProcessorMetrics } from './metrics.js';

const config = loadConfig({
  path:
    process.env.CONFIG_PATH ??
    fileURLToPath(new URL('../../../config/default.yaml', import.meta.url)),
});
const logger = pino({ level: config.app.logLevel });
const replay = config.runtime.replayMode;
const source: Source = replay ? 'replay' : 'live';
const names = topicNames(config, replay);
const input = inputTopic(config, 'klines', replay);
const version = configVersion(config.detector);
const metrics = createProcessorMetrics();

const engines = new Map(
  config.binance.symbols.map((symbol) => [symbol, new DetectorEngine(symbol, config.detector)]),
);

logger.info({ input, source, configVersion: version }, 'processor starting');

const kafka = await createProcessorKafka(
  config,
  replay
    ? `${config.kafka.consumerGroups.processor}-replay`
    : config.kafka.consumerGroups.processor,
  input,
  replay,
);

const status = {
  running: false,
  lastRowAt: null as number | null,
  lastAlertAt: null as number | null,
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
  metrics.invalid.inc({ reason: 'invalid' });
  logger.warn({ topic, partition, offset, reason }, 'message routed to DLQ');
}

await kafka.consumer.run({
  autoCommit: false,
  eachMessage: async ({ topic, partition, message }) => {
    const raw = message.value?.toString('utf8') ?? '';
    const offset = message.offset;
    const commit = () =>
      kafka.consumer.commitOffsets([{ topic, partition, offset: String(Number(offset) + 1) }]);

    const decoded = decodeMessage(message.value ?? Buffer.from(''), klineSchema);
    if (!decoded.ok) {
      await routeToDlq(topic, partition, offset, raw, decoded.error);
      await commit();
      return;
    }

    const kline = decoded.value;
    const engine = engines.get(kline.symbol);
    if (!engine) {
      await routeToDlq(topic, partition, offset, raw, `symbol not monitored: ${kline.symbol}`);
      await commit();
      return;
    }

    const output = engine.process(kline);
    if (!output) {
      await commit();
      return;
    }

    const now = Date.now();
    const latencyMs = measureLatency(now, kline.closeTime);
    const row = buildVolatilityRow(output.row, { configVersion: version, source, latencyMs });
    const alerts = buildAlertEvents(output.alerts, { configVersion: version, source });

    const rowResult = volatilityRowSchema.safeParse(row);
    if (!rowResult.success) {
      await routeToDlq(
        topic,
        partition,
        offset,
        raw,
        `invalid volatility row: ${rowResult.error.issues.map((issue) => issue.message).join('; ')}`,
      );
      await commit();
      return;
    }

    for (const alert of alerts) {
      const result = alertEventSchema.safeParse(alert);
      if (!result.success) {
        await routeToDlq(
          topic,
          partition,
          offset,
          raw,
          `invalid alert: ${result.error.issues.map((issue) => issue.message).join('; ')}`,
        );
        await commit();
        return;
      }
    }

    await kafka.producer.send({
      topic: names.volatility,
      messages: [{ key: row.symbol, value: JSON.stringify(rowResult.data) }],
    });
    metrics.rows.inc({ symbol: row.symbol });
    metrics.latency.observe({ symbol: row.symbol }, latencyMs);
    status.lastRowAt = now;

    if (alerts.length > 0) {
      await kafka.producer.send({
        topic: names.alerts,
        messages: alerts.map((alert) => ({
          key: alert.symbol,
          value: JSON.stringify(alert),
        })),
      });
      for (const alert of alerts) {
        metrics.alerts.inc({ symbol: alert.symbol, type: alert.type });
      }
      status.lastAlertAt = now;
    }

    await commit();
  },
});
status.running = true;

const app = Fastify({ loggerInstance: logger });
app.get('/healthz', async () => ({
  status: status.running ? 'ok' : 'degraded',
  source,
  configVersion: version,
  lastRowAgeMs: status.lastRowAt === null ? null : Date.now() - status.lastRowAt,
  lastAlertAgeMs: status.lastAlertAt === null ? null : Date.now() - status.lastAlertAt,
  symbols: Object.fromEntries(
    [...engines.entries()].map(([symbol, engine]) => [symbol, engine.warmup()]),
  ),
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

await app.listen({ port: config.services.processorPort, host: '0.0.0.0' });
logger.info({ port: config.services.processorPort, input }, 'processor started');

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'processor shutting down');
  status.running = false;
  await app.close();
  await kafka.disconnect();
}

process.once('SIGINT', () => {
  void shutdown('SIGINT');
});
process.once('SIGTERM', () => {
  void shutdown('SIGTERM');
});
