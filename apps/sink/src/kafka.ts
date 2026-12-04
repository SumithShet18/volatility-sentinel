import { Kafka, type Consumer, type Producer } from 'kafkajs';
import type { AppConfig } from '@volsentry/config';
import { topicPlan, type TopicSpec } from '@volsentry/messaging';

export interface SinkKafka {
  consumer: Consumer;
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

export async function ensureTopics(config: AppConfig): Promise<void> {
  const kafka = new Kafka({
    clientId: `${config.kafka.clientId}-sink-admin`,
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

export async function createSinkConsumer(
  config: AppConfig,
  groupId: string,
  topics: readonly string[],
  fromBeginning: boolean,
): Promise<SinkKafka> {
  await ensureTopics(config);

  const kafka = new Kafka({
    clientId: config.kafka.clientId,
    brokers: config.kafka.brokers,
    retry: { retries: 10, initialRetryTime: 500, maxRetryTime: 30_000 },
  });
  const producer = kafka.producer({ allowAutoTopicCreation: false });
  const consumer = kafka.consumer({ groupId, allowAutoTopicCreation: false });
  await producer.connect();
  await consumer.connect();
  for (const topic of topics) {
    await consumer.subscribe({ topic, fromBeginning });
  }

  return {
    producer,
    consumer,
    disconnect: async () => {
      await consumer.disconnect();
      await producer.disconnect();
    },
  };
}
