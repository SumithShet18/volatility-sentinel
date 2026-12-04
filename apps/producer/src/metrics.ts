import { Counter, Gauge, Registry } from 'prom-client';

export interface ProducerMetrics {
  registry: Registry;
  klinesPublished: Counter<'symbol'>;
  tradesPublished: Counter<'symbol'>;
  invalidMessages: Counter<'reason'>;
  reconnects: Counter<'endpoint'>;
  lastMessageTimestamp: Gauge;
}

export function createProducerMetrics(): ProducerMetrics {
  const registry = new Registry();
  const klinesPublished = new Counter({
    name: 'producer_klines_published_total',
    help: 'Closed 1m klines published to Kafka',
    labelNames: ['symbol'],
    registers: [registry],
  });
  const tradesPublished = new Counter({
    name: 'producer_trades_published_total',
    help: 'Sampled trades published to Kafka',
    labelNames: ['symbol'],
    registers: [registry],
  });
  const invalidMessages = new Counter({
    name: 'producer_invalid_messages_total',
    help: 'Frames rejected during normalisation',
    labelNames: ['reason'],
    registers: [registry],
  });
  const reconnects = new Counter({
    name: 'producer_reconnects_total',
    help: 'WebSocket reconnect attempts',
    labelNames: ['endpoint'],
    registers: [registry],
  });
  const lastMessageTimestamp = new Gauge({
    name: 'producer_last_message_timestamp_seconds',
    help: 'Unix timestamp of the last inbound WebSocket frame',
    registers: [registry],
  });

  return {
    registry,
    klinesPublished,
    tradesPublished,
    invalidMessages,
    reconnects,
    lastMessageTimestamp,
  };
}
