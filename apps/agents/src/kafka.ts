import { Kafka, type Consumer, type Producer } from 'kafkajs';
import type { AppConfig } from '@volsentry/config';
import { topicPlan, type TopicSpec } from '@volsentry/messaging';

export interface AgentsKafka {
  producer: Producer;
  consumer: Consumer;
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

async function ensureTopics(kafka: Kafka, config: AppConfig): Promise<void> {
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

/**
 * KafkaJS only heartbeats between `eachMessage` calls, so a handler that runs
 * longer than the group session timeout gets its member evicted mid-run. The
 * next offset commit then fails with "The coordinator is not aware of this
 * member" and the consumer thread stops for good while the HTTP server keeps
 * answering. Beat explicitly while the handler runs; if the process really is
 * wedged the beats stop too and the group still reclaims the partition.
 */
export function keepConsumerAlive(
  heartbeat: () => Promise<void>,
  onError: (error: unknown) => void,
  intervalMs = 10_000,
): () => void {
  const timer = setInterval(() => {
    heartbeat().catch(onError);
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}

export async function createAgentsKafka(
  config: AppConfig,
  groupId: string,
  inputTopic: string,
  fromBeginning: boolean,
): Promise<AgentsKafka> {
  const kafka = new Kafka({
    clientId: `${config.kafka.clientId}-agents`,
    brokers: config.kafka.brokers,
    retry: { retries: 10, initialRetryTime: 500, maxRetryTime: 30_000 },
  });
  await ensureTopics(kafka, config);

  const producer = kafka.producer({
    idempotent: true,
    maxInFlightRequests: 5,
    allowAutoTopicCreation: false,
  });
  const consumer = kafka.consumer({ groupId });
  await producer.connect();
  await consumer.connect();
  await consumer.subscribe({ topic: inputTopic, fromBeginning });

  return {
    producer,
    consumer,
    disconnect: async () => {
      await consumer.disconnect().catch(() => undefined);
      await producer.disconnect().catch(() => undefined);
    },
  };
}
