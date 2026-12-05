import { fileURLToPath } from 'node:url';
import { Kafka } from 'kafkajs';
import { Pool } from 'pg';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { KafkaContainer, type StartedKafkaContainer } from '@testcontainers/kafka';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '@volsentry/config';
import { topicPlan } from '@volsentry/messaging';
import { runMigrations } from '../../apps/sink/src/migrations.js';

const configPath = fileURLToPath(new URL('../../config/default.yaml', import.meta.url));

let timescale: StartedTestContainer | undefined;
let kafkaContainer: StartedKafkaContainer | undefined;
let pool: Pool | undefined;
let kafka: Kafka | undefined;

function requireValue<T>(value: T | undefined, name: string): T {
  if (value === undefined) throw new Error(`${name} was not initialised`);
  return value;
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

beforeAll(async () => {
  timescale = await new GenericContainer('timescale/timescaledb:2.17.2-pg16')
    .withEnvironment({
      POSTGRES_USER: 'volsentry',
      POSTGRES_PASSWORD: 'volsentry_dev',
      POSTGRES_DB: 'volsentry',
    })
    .withExposedPorts(5432)
    .withWaitStrategy(Wait.forLogMessage('database system is ready to accept connections', 2))
    .withStartupTimeout(120_000)
    .start();

  pool = new Pool({
    connectionString: `postgres://volsentry:volsentry_dev@${timescale.getHost()}:${timescale.getMappedPort(5432)}/volsentry`,
  });

  kafkaContainer = await new KafkaContainer('confluentinc/cp-kafka:7.7.0')
    .withKraft()
    .withStartupTimeout(180_000)
    .start();

  kafka = new Kafka({
    clientId: 'vs-integration',
    brokers: [`${kafkaContainer.getHost()}:${kafkaContainer.getMappedPort(9093)}`],
  });
});

afterAll(async () => {
  await pool?.end();
  await kafkaContainer?.stop();
  await timescale?.stop();
});

describe('Testcontainers infrastructure', () => {
  it('applies every SQL migration to TimescaleDB, including the agent layer', async () => {
    const database = requireValue(pool, 'pool');
    const applied = await runMigrations(database);
    expect(applied).toContain('0005_agent_layer');

    const tables = await database.query<{ name: string; reg: string | null }>(`
      SELECT name, to_regclass('public.' || name)::text AS reg
      FROM unnest(ARRAY[
        'agent_plans', 'agent_traces', 'handoffs', 'llm_usage',
        'daily_llm_cost', 'investigation_requests', 'investigations'
      ]) AS name
    `);
    for (const table of tables.rows) {
      expect(table.reg, `${table.name} should exist`).not.toBeNull();
    }

    await database.query(
      `INSERT INTO agent_plans
         (plan_id, investigation_id, created_at, revision, selected_by, goals, specialists, rationale, policy_version)
       VALUES ($1, $2, now(), 0, 'policy', $3::jsonb, $4::jsonb, $5, $6)`,
      [
        'plan-integration',
        'inv-integration',
        JSON.stringify([
          {
            id: 'g1',
            description: 'Establish whether the move is a regime break',
            priority: 1,
            status: 'planned',
          },
        ]),
        JSON.stringify(['anomaly_investigator', 'risk_assessor', 'reporter']),
        'Mandatory route required by policy.',
        'policy-1',
      ],
    );

    const inserted = await database.query<{ goals: unknown }>(
      'SELECT goals FROM agent_plans WHERE plan_id = $1',
      ['plan-integration'],
    );
    expect(inserted.rows[0]?.goals).toEqual([
      {
        id: 'g1',
        description: 'Establish whether the move is a regime break',
        priority: 1,
        status: 'planned',
      },
    ]);
  });

  it('creates and consumes through a real Kafka broker', async () => {
    const client = requireValue(kafka, 'kafka');
    const config = loadConfig({ path: configPath });
    const specs = topicPlan(config);
    const topic = config.kafka.topics.alerts;

    const admin = client.admin();
    await admin.connect();
    try {
      await admin.createTopics({
        waitForLeaders: true,
        topics: specs.map((spec) => ({
          topic: spec.topic,
          numPartitions: spec.partitions,
          replicationFactor: 1,
          configEntries: [
            { name: 'retention.ms', value: String(spec.retentionMs) },
            { name: 'cleanup.policy', value: spec.cleanupPolicy ?? 'delete' },
          ],
        })),
      });
      const listed = await admin.listTopics();
      expect(listed).toContain(topic);
    } finally {
      await admin.disconnect();
    }

    const groupId = `vs-integration-${Date.now()}`;
    const producer = client.producer();
    const consumer = client.consumer({ groupId });
    await producer.connect();
    await consumer.connect();
    try {
      await consumer.subscribe({ topic, fromBeginning: true });

      const received = new Promise<string>((resolve) => {
        void consumer.run({
          eachMessage: async ({ message }) => {
            resolve(message.value?.toString('utf8') ?? '');
          },
        });
      });

      await producer.send({
        topic,
        messages: [{ key: 'BTCUSDT', value: JSON.stringify({ alertId: 'integration-1' }) }],
      });

      await expect(withTimeout(received, 30_000, 'Kafka message')).resolves.toContain(
        'integration-1',
      );
    } finally {
      await consumer.disconnect();
      await producer.disconnect();
    }
  });
});
