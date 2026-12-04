import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import pino from 'pino';
import { loadConfig } from '@volsentry/config';
import { topicNames } from '@volsentry/messaging';
import type { Kline, Trade } from '@volsentry/schemas';
import { normaliseStreamMessage } from './binance.js';
import { createProducer, publishKlines, publishTrades } from './kafka.js';
import { createProducerMetrics } from './metrics.js';
import { fetchClosedKlines } from './rest.js';
import { BinanceStream } from './stream.js';

const MINUTE_MS = 60_000;

const config = loadConfig({
  path:
    process.env.CONFIG_PATH ??
    fileURLToPath(new URL('../../../config/default.yaml', import.meta.url)),
});
const logger = pino({ level: config.app.logLevel });
const metrics = createProducerMetrics();
const names = topicNames(config, false);
const handle = await createProducer(config);

const status = {
  connected: false,
  lastMessageAt: null as number | null,
};
const lastOpenTime = new Map<string, number>();
const lastTradeAt = new Map<string, number>();
const queues = new Map<string, Promise<void>>();

function enqueue(symbol: string, task: () => Promise<void>): void {
  const previous = queues.get(symbol) ?? Promise.resolve();
  const next = previous.then(task).catch((error: unknown) => {
    logger.error({ symbol, err: (error as Error).message }, 'pipeline task failed');
  });
  queues.set(symbol, next);
}

async function publishOne(kline: Kline): Promise<void> {
  const last = lastOpenTime.get(kline.symbol);
  if (last !== undefined && kline.openTime <= last) return;

  await publishKlines(handle.producer, names.klines, [kline]);
  lastOpenTime.set(kline.symbol, kline.openTime);
  metrics.klinesPublished.inc({ symbol: kline.symbol });
}

async function handleClosedKline(kline: Kline): Promise<void> {
  const last = lastOpenTime.get(kline.symbol);

  if (last !== undefined && kline.openTime > last + MINUTE_MS) {
    try {
      const missing = await fetchClosedKlines({
        restUrl: config.binance.restUrl,
        symbol: kline.symbol,
        startTime: last + MINUTE_MS,
        endTime: kline.openTime - MINUTE_MS,
        now: Date.now(),
      });
      for (const candle of missing) {
        await publishOne(candle);
      }
      if (missing.length > 0) {
        logger.info(
          { symbol: kline.symbol, minutes: missing.length },
          'filled kline gap from REST',
        );
      }
    } catch (error) {
      logger.warn(
        { symbol: kline.symbol, err: (error as Error).message },
        'gap backfill failed; detector will treat the gap explicitly',
      );
    }
  }

  await publishOne(kline);
}

async function publishBackfill(symbol: string): Promise<void> {
  const now = Date.now();
  const startTime = now - config.binance.backfillMinutes * MINUTE_MS;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const klines = await fetchClosedKlines({
        restUrl: config.binance.restUrl,
        symbol,
        startTime,
        endTime: now,
        now,
      });
      for (const kline of klines) {
        await publishOne(kline);
      }
      logger.info({ symbol, minutes: klines.length }, 'startup backfill published');
      return;
    } catch (error) {
      logger.warn(
        { symbol, attempt, err: (error as Error).message },
        'startup backfill attempt failed',
      );
      if (attempt === 3) return;
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
}

function handleFrame(raw: string, ingestTime: number): void {
  status.lastMessageAt = ingestTime;
  metrics.lastMessageTimestamp.set(ingestTime / 1000);

  const result = normaliseStreamMessage(raw, config.binance.symbols, ingestTime);
  switch (result.kind) {
    case 'trade': {
      const trade: Trade = result.value;
      const last = lastTradeAt.get(trade.symbol) ?? 0;
      if (ingestTime - last < config.binance.tradeSampleMs) return;
      lastTradeAt.set(trade.symbol, ingestTime);
      enqueue(trade.symbol, async () => {
        await publishTrades(handle.producer, names.ticks, [trade]);
        metrics.tradesPublished.inc({ symbol: trade.symbol });
      });
      return;
    }
    case 'kline': {
      const kline = result.value;
      enqueue(kline.symbol, () => handleClosedKline(kline));
      return;
    }
    case 'invalid': {
      metrics.invalidMessages.inc({ reason: result.reason.split(':')[0] ?? 'invalid' });
      logger.warn({ reason: result.reason }, 'discarded invalid Binance frame');
      return;
    }
    case 'ignored':
      return;
  }
}

const streamRef: { current: BinanceStream | null } = { current: null };
const stream = new BinanceStream({
  urls: config.binance.wsUrls,
  symbols: config.binance.symbols,
  rotateHours: config.binance.wsRotateHours,
  log: logger,
  onFrame: handleFrame,
  onOpen: () => {
    status.connected = true;
  },
  onDown: (reason) => {
    status.connected = false;
    metrics.reconnects.inc({ endpoint: String(streamRef.current?.endpointIndex ?? 0) });
    logger.warn({ reason }, 'binance websocket disconnected');
  },
});
streamRef.current = stream;

const app = Fastify({ loggerInstance: logger });
app.get('/healthz', async () => {
  const age = status.lastMessageAt === null ? null : Date.now() - status.lastMessageAt;
  return {
    status: status.connected ? 'ok' : 'degraded',
    websocket: { connected: status.connected, lastMessageAgeMs: age },
    symbols: config.binance.symbols,
  };
});
app.get('/readyz', async (_request, reply) => {
  if (!status.connected) {
    return reply.code(503).send({ status: 'not_ready', reason: 'websocket disconnected' });
  }
  return { status: 'ready' };
});
app.get('/metrics', async (_request, reply) => {
  reply.header('content-type', metrics.registry.contentType);
  return metrics.registry.metrics();
});

await Promise.all(config.binance.symbols.map((symbol) => publishBackfill(symbol)));
await app.listen({ port: config.services.producerPort, host: '0.0.0.0' });
stream.start();
logger.info(
  { port: config.services.producerPort, symbols: config.binance.symbols },
  'producer started',
);

async function shutdown(signal: string): Promise<void> {
  logger.info({ signal }, 'producer shutting down');
  stream.stop();
  await app.close();
  await Promise.allSettled([...queues.values()]);
  await handle.disconnect();
}

process.once('SIGINT', () => {
  void shutdown('SIGINT');
});
process.once('SIGTERM', () => {
  void shutdown('SIGTERM');
});
