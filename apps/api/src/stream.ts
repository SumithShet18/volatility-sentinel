import { Kafka, type Consumer } from 'kafkajs';
import { z } from 'zod';
import type { AppConfig } from '@volsentry/config';
import { decodeMessage, topicNames, topicPlan, type TopicSpec } from '@volsentry/messaging';
import {
  alertEventSchema,
  investigationEventSchema,
  investigationReportSchema,
  volatilityRowSchema,
} from '@volsentry/schemas';

/**
 * The published shape of one progress event. The envelope carries the global
 * event id, which the SSE stream uses as its resume cursor.
 */
export const investigationEventEnvelopeSchema = z
  .object({
    eventId: z.number().int().nonnegative(),
    event: investigationEventSchema,
  })
  .strict();

export type InvestigationEventEnvelope = z.infer<typeof investigationEventEnvelopeSchema>;

export type StreamChannel = 'volatility' | 'alerts' | 'investigations' | 'investigation-events';
export type StreamPayload = {
  channel: StreamChannel;
  symbol: string | null;
  /** The stream cursor. Every frame carries one so a client can resume. */
  id: string | null;
  data: unknown;
};

export interface SseClient {
  id: string;
  channels: Set<StreamChannel>;
  symbols: Set<string> | null;
  /** The last event id the client already has, from `Last-Event-ID`. */
  lastEventId: number | null;
  write: (chunk: string) => boolean;
  end: () => void;
  closed: () => boolean;
}

export interface StreamStats {
  clients: number;
  received: number;
  sent: number;
  dropped: number;
  kafka: 'ok' | 'unavailable';
  lastError: string | null;
}

export interface StreamHub {
  start: () => Promise<void>;
  addClient: (client: SseClient) => () => void;
  broadcast: (payload: StreamPayload) => void;
  stats: () => StreamStats;
  close: () => Promise<void>;
}

async function ensureTopics(config: AppConfig): Promise<void> {
  const kafka = new Kafka({
    clientId: `${config.kafka.clientId}-api-admin`,
    brokers: config.kafka.brokers,
    retry: { retries: 5, initialRetryTime: 500 },
  });
  const admin = kafka.admin();
  await admin.connect();
  try {
    const existing = new Set(await admin.listTopics());
    const create = (spec: TopicSpec) => ({
      topic: spec.topic,
      numPartitions: spec.partitions,
      replicationFactor: 1,
      configEntries: [
        { name: 'retention.ms', value: String(spec.retentionMs) },
        { name: 'cleanup.policy', value: spec.cleanupPolicy ?? 'delete' },
      ],
    });

    const missing = topicPlan(config).filter((spec) => !existing.has(spec.topic));
    if (missing.length > 0) {
      await admin.createTopics({ waitForLeaders: true, topics: missing.map(create) });
    }
  } finally {
    await admin.disconnect();
  }
}

export function createStreamHub(
  config: AppConfig,
  options: { heartbeatMs?: number } = {},
): StreamHub {
  const names = topicNames(config, config.runtime.replayMode);
  const channelsByTopic: Record<string, StreamChannel> = {
    [names.volatility]: 'volatility',
    [names.alerts]: 'alerts',
    [names.investigations]: 'investigations',
    [names.investigationEvents]: 'investigation-events',
  };
  const clients = new Map<string, SseClient>();
  const stats: StreamStats = {
    clients: 0,
    received: 0,
    sent: 0,
    dropped: 0,
    kafka: 'unavailable',
    lastError: null,
  };

  const heartbeat = setInterval(() => {
    for (const client of clients.values()) {
      if (client.closed()) {
        clients.delete(client.id);
        continue;
      }
      client.write(': heartbeat\n\n');
    }
    stats.clients = clients.size;
  }, options.heartbeatMs ?? 15_000);
  heartbeat.unref();

  const kafka = new Kafka({
    clientId: `${config.kafka.clientId}-api-sse`,
    brokers: config.kafka.brokers,
    retry: { retries: 5, initialRetryTime: 500 },
  });
  const consumer: Consumer = kafka.consumer({
    groupId: config.runtime.replayMode
      ? `${config.kafka.consumerGroups.api}-replay`
      : config.kafka.consumerGroups.api,
    allowAutoTopicCreation: false,
  });

  function broadcast(payload: StreamPayload): void {
    stats.received += 1;
    const id = payload.id === null ? '' : `id: ${payload.id}\n`;
    const line = `event: ${payload.channel}\n${id}data: ${JSON.stringify(payload.data)}\n\n`;

    for (const client of clients.values()) {
      if (!client.channels.has(payload.channel)) continue;
      if (payload.symbol && client.symbols && !client.symbols.has(payload.symbol)) continue;
      if (client.closed()) {
        clients.delete(client.id);
        continue;
      }
      if (!client.write(line)) {
        stats.dropped += 1;
        continue;
      }
      stats.sent += 1;
    }
    stats.clients = clients.size;
  }

  function dispatch(topic: string, rawValue: Buffer | null): void {
    const channel = channelsByTopic[topic];
    if (!channel) return;
    const buffer = rawValue ?? Buffer.from('');

    if (channel === 'volatility') {
      const decoded = decodeMessage(buffer, volatilityRowSchema);
      if (decoded.ok) {
        broadcast({
          channel,
          symbol: decoded.value.symbol,
          id: null,
          data: decoded.value,
        });
      }
      return;
    }

    if (channel === 'alerts') {
      const decoded = decodeMessage(buffer, alertEventSchema);
      if (decoded.ok) {
        broadcast({ channel, symbol: decoded.value.symbol, id: null, data: decoded.value });
      }
      return;
    }

    if (channel === 'investigation-events') {
      const decoded = decodeMessage(buffer, investigationEventEnvelopeSchema);
      if (decoded.ok) {
        broadcast({
          channel,
          symbol: decoded.value.event.symbol,
          id: String(decoded.value.eventId),
          data: decoded.value.event,
        });
      }
      return;
    }

    const decoded = decodeMessage(buffer, investigationReportSchema);
    if (decoded.ok) {
      broadcast({ channel, symbol: decoded.value.symbol, id: null, data: decoded.value });
    }
  }

  return {
    async start() {
      try {
        await ensureTopics(config);
        await consumer.connect();
        for (const topic of Object.keys(channelsByTopic)) {
          await consumer.subscribe({ topic, fromBeginning: false });
        }
        void consumer
          .run({
            eachMessage: async ({ topic, message }) => {
              dispatch(topic, message.value);
            },
          })
          .catch((error: unknown) => {
            stats.kafka = 'unavailable';
            stats.lastError = (error as Error).message;
          });
        stats.kafka = 'ok';
        stats.lastError = null;
      } catch (error) {
        stats.kafka = 'unavailable';
        stats.lastError = (error as Error).message;
        await consumer.disconnect().catch(() => undefined);
      }
    },
    addClient(client) {
      clients.set(client.id, client);
      stats.clients = clients.size;
      return () => {
        clients.delete(client.id);
        stats.clients = clients.size;
      };
    },
    broadcast,
    stats() {
      return { ...stats, clients: clients.size };
    },
    async close() {
      clearInterval(heartbeat);
      for (const client of clients.values()) client.end();
      clients.clear();
      await consumer.disconnect().catch(() => undefined);
    },
  };
}
