import { Kafka, type Producer } from 'kafkajs';
import type { AppConfig } from '@volsentry/config';
import { topicPlan, type TopicSpec } from '@volsentry/messaging';
import type { Kline, Trade } from '@volsentry/schemas';

export interface ProducerHandle {
  producer: Producer;
  disconnect: () => Promise<void>;
}

async function ensureTopic(admin: ReturnType<Kafka['admin']>, spec: TopicSpec): Promise<void> {
  await admin.createTopics({
    waitForLeaders: true,
    topics: [
      {
        topic: spec.topic,
        numPartitions: spec.partitions,
        replicationFactor: 1,
        configEntries: [
          { name: 'retention.ms', value: String(spec.retentionMs) },
          { name: 'cleanup.policy', value: spec.cleanupPolicy ?? 'delete' },
        ],
      },
    ],
  });
}

function isAlreadyExists(error: unknown): boolean {
  const typed = error as { type?: string; message?: string };
  return typed.type === 'TOPIC_ALREADY_EXISTS' || /already exists/i.test(typed.message ?? '');
}

/** Creates missing topics. Safe to call from any service at startup. */
export async function ensureTopics(config: AppConfig): Promise<void> {
  const kafka = new Kafka({
    clientId: `${config.kafka.clientId}-admin`,
    brokers: config.kafka.brokers,
    retry: { retries: 10, initialRetryTime: 500 },
  });
  const admin = kafka.admin();
  await admin.connect();
  try {
    const existing = new Set(await admin.listTopics());
    for (const spec of topicPlan(config)) {
      if (existing.has(spec.topic)) continue;
      try {
        await ensureTopic(admin, spec);
      } catch (error) {
        if (!isAlreadyExists(error)) throw error;
      }
    }
  } finally {
    await admin.disconnect();
  }
}

export async function createProducer(config: AppConfig): Promise<ProducerHandle> {
  await ensureTopics(config);

  const kafka = new Kafka({
    clientId: config.kafka.clientId,
    brokers: config.kafka.brokers,
    retry: { retries: 10, initialRetryTime: 500, maxRetryTime: 30_000 },
  });
  const producer = kafka.producer({
    idempotent: true,
    maxInFlightRequests: 5,
    allowAutoTopicCreation: false,
  });
  await producer.connect();

  return {
    producer,
    disconnect: async () => {
      await producer.disconnect();
    },
  };
}

export async function publishKlines(
  producer: Producer,
  topic: string,
  klines: readonly Kline[],
): Promise<number> {
  if (klines.length === 0) return 0;
  await producer.send({
    topic,
    messages: klines.map((kline) => ({
      key: kline.symbol,
      value: JSON.stringify(kline),
    })),
  });
  return klines.length;
}

export async function publishTrades(
  producer: Producer,
  topic: string,
  trades: readonly Trade[],
): Promise<number> {
  if (trades.length === 0) return 0;
  await producer.send({
    topic,
    messages: trades.map((trade) => ({
      key: trade.symbol,
      value: JSON.stringify(trade),
    })),
  });
  return trades.length;
}
