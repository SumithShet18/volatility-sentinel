import { Kafka, type Admin } from 'kafkajs';
import type { AppConfig } from '@volsentry/config';
import type { z } from 'zod';
import type { pipelineResponseSchema } from './schemas.js';

export type PipelineSnapshot = z.infer<typeof pipelineResponseSchema>;
type ConsumerGroup = PipelineSnapshot['groups'][number];

export interface CommittedOffsets {
  topic: string;
  partitions: Array<{ partition: number; offset: string }>;
}

export interface TopicOffsets {
  topic: string;
  partitions: Array<{ partition: number; low: string; high: string }>;
}

/**
 * Computes lag for one consumer group from committed offsets and log-end
 * offsets. A group that has not committed an offset is measured from the
 * partition low watermark, which is what `kafka-consumer-groups` reports.
 */
export function computeGroupLag(
  groupId: string,
  state: string,
  members: number,
  committed: readonly CommittedOffsets[],
  topicOffsets: readonly TopicOffsets[],
): ConsumerGroup {
  const partitions = committed.flatMap((topic) =>
    topic.partitions.map((partition) => {
      const log = topicOffsets
        .find((candidate) => candidate.topic === topic.topic)
        ?.partitions.find((candidate) => candidate.partition === partition.partition);
      const logEnd = log ? Number(log.high) : null;
      const low = log ? Number(log.low) : 0;
      const rawCommitted = Number(partition.offset);
      const effective = rawCommitted < low ? low : rawCommitted;
      const lag = logEnd === null ? null : Math.max(0, logEnd - effective);

      return {
        topic: topic.topic,
        partition: partition.partition,
        committed: rawCommitted < 0 ? null : rawCommitted,
        logEnd,
        lag,
      };
    }),
  );

  const known = partitions.filter((partition) => partition.lag !== null);
  return {
    groupId,
    state,
    members,
    totalLag: known.length === 0 ? null : known.reduce((sum, item) => sum + (item.lag ?? 0), 0),
    partitions,
    ...(known.length === 0 ? { error: 'no committed offsets' } : {}),
  };
}

export function serviceHealthUrls(config: AppConfig): Array<{ name: string; url: string }> {
  const host = config.services.host;
  return [
    { name: 'producer', url: `http://${host}:${config.services.producerPort}/healthz` },
    { name: 'processor', url: `http://${host}:${config.services.processorPort}/healthz` },
    { name: 'sink', url: `http://${host}:${config.services.sinkPort}/healthz` },
    { name: 'agents', url: `http://${host}:${config.services.agentsPort}/healthz` },
  ];
}

export interface PipelineMonitor {
  snapshot(): Promise<PipelineSnapshot>;
  close(): Promise<void>;
}

interface SnapshotCache {
  value: PipelineSnapshot;
  expiresAt: number;
}

export function createPipelineMonitor(
  config: AppConfig,
  options: { ttlMs?: number; timeoutMs?: number } = {},
): PipelineMonitor {
  const ttlMs = options.ttlMs ?? 5_000;
  const timeoutMs = options.timeoutMs ?? 2_000;
  const kafka = new Kafka({
    clientId: `${config.kafka.clientId}-api-admin`,
    brokers: config.kafka.brokers,
    retry: { retries: 3, initialRetryTime: 300 },
  });

  let admin: Admin | null = null;
  let connecting: Promise<Admin> | null = null;
  let cache: SnapshotCache | null = null;
  let inflight: Promise<PipelineSnapshot> | null = null;

  async function getAdmin(): Promise<Admin> {
    if (admin) return admin;
    if (!connecting) {
      const candidate = kafka.admin();
      connecting = candidate
        .connect()
        .then(() => {
          admin = candidate;
          return candidate;
        })
        .catch(async (error: unknown) => {
          await candidate.disconnect().catch(() => undefined);
          throw error;
        })
        .finally(() => {
          connecting = null;
        });
    }
    return connecting;
  }

  async function checkServices(): Promise<{
    services: PipelineSnapshot['services'];
    groups: PipelineSnapshot['groups'];
    topics: PipelineSnapshot['topics'];
    broker: PipelineSnapshot['broker'];
  }> {
    const serviceResults = await Promise.all(
      serviceHealthUrls(config).map(async ({ name, url }) => {
        const started = performance.now();
        try {
          const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
          const body = (await response.json()) as Record<string, unknown>;
          return {
            name,
            url,
            status: response.ok ? ('ok' as const) : ('unavailable' as const),
            latencyMs: Math.round(performance.now() - started),
            detail: body,
          };
        } catch {
          return { name, url, status: 'unavailable' as const, latencyMs: null, detail: null };
        }
      }),
    );

    try {
      const client = await getAdmin();
      const cluster = await client.describeCluster();
      const groupIds = [
        config.kafka.consumerGroups.processor,
        config.kafka.consumerGroups.sink,
        config.kafka.consumerGroups.agents,
        config.kafka.consumerGroups.api,
      ];
      const descriptions = await client.describeGroups(groupIds);

      const topicNames = [
        config.kafka.topics.ticks,
        config.kafka.topics.klines,
        config.kafka.topics.volatility,
        config.kafka.topics.alerts,
        config.kafka.topics.investigations,
      ];

      const topicOffsets: TopicOffsets[] = (
        await Promise.all(
          topicNames.map(async (topic): Promise<TopicOffsets | null> => {
            try {
              const partitions = await client.fetchTopicOffsets(topic);
              return {
                topic,
                partitions: partitions.map((partition) => ({
                  partition: partition.partition,
                  low: partition.low,
                  high: partition.high,
                })),
              };
            } catch {
              return null;
            }
          }),
        )
      ).filter((item): item is TopicOffsets => item !== null);

      const groups: ConsumerGroup[] = await Promise.all(
        descriptions.groups.map(async (description) => {
          try {
            const committed = await client.fetchOffsets({ groupId: description.groupId });
            return computeGroupLag(
              description.groupId,
              description.state,
              description.members.length,
              committed,
              topicOffsets,
            );
          } catch (error) {
            return {
              groupId: description.groupId,
              state: description.state,
              members: description.members.length,
              totalLag: null,
              partitions: [],
              error: (error as Error).message,
            };
          }
        }),
      );

      const topics = topicOffsets.map((topic: TopicOffsets) => ({
        topic: topic.topic,
        partitions: topic.partitions.length,
        messages: topic.partitions.reduce(
          (sum, partition) => sum + Math.max(0, Number(partition.high) - Number(partition.low)),
          0,
        ),
      }));

      return {
        services: serviceResults,
        groups,
        topics,
        broker: {
          status: 'ok',
          brokers: cluster.brokers.map((broker) => `${broker.host}:${broker.port}`),
          error: null,
        },
      };
    } catch (error) {
      return {
        services: serviceResults,
        groups: [],
        topics: [],
        broker: {
          status: 'unavailable',
          brokers: [],
          error: (error as Error).message,
        },
      };
    }
  }

  return {
    async snapshot() {
      if (cache && cache.expiresAt > Date.now()) return cache.value;
      if (inflight) return inflight;

      inflight = (async () => {
        const { services, groups, topics, broker } = await checkServices();
        const value: PipelineSnapshot = {
          generatedAt: new Date().toISOString(),
          database: { status: 'ok', latencyMs: null },
          broker,
          groups,
          topics,
          services,
          freshness: [],
        };
        cache = { value, expiresAt: Date.now() + ttlMs };
        return value;
      })().finally(() => {
        inflight = null;
      });

      return inflight;
    },
    async close() {
      if (admin) {
        await admin.disconnect().catch(() => undefined);
        admin = null;
      }
    },
  };
}
