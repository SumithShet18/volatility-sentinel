import { fileURLToPath } from 'node:url';
import { Kafka } from 'kafkajs';
import { Pool } from 'pg';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
import { KafkaContainer, type StartedKafkaContainer } from '@testcontainers/kafka';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '@volsentry/config';
import { topicPlan } from '@volsentry/messaging';
import type { AgentId } from '@volsentry/schemas';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import {
  PostgresHandoffStore,
  PostgresPlanStore,
  PostgresNewsCache,
  PostgresNewsCreditLedger,
  PostgresTraceStore,
  PostgresUsageStore,
  buildInvestigationGraph,
  resumeInvestigation,
  runInvestigation,
  type AlertSignal,
  type InvestigationGraphDeps,
  type SpecialistOutcome,
  type SpecialistRunner,
} from '../../packages/agents-core/src/index.js';
import {
  createToolDatabase,
  executeTool,
  findSimilarEpisodesTool,
  getAlertContextTool,
  getDetectorSnapshotTool,
  getReturnsMultiHorizonTool,
  getThresholdConfigTool,
  recallPastInvestigationsTool,
  riskScoreTool,
} from '../../packages/agents-core/src/tools/index.js';
import { ensureReadOnlyRole } from '../../apps/sink/src/readonly-role.js';
import { ARCHIVE_FILE_UPSERT, archiveFileParams } from '../../apps/sink/src/archive-manifest.js';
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
        'daily_llm_cost', 'investigation_requests', 'investigations',
        'archive_files', 'news_cache', 'news_credit_usage'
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

    await database.query(
      ARCHIVE_FILE_UPSERT,
      archiveFileParams({
        fileName: 'BTCUSDT-1m-2020-01.csv',
        fileSha256: 'integration-hash',
        symbol: 'BTCUSDT',
        bytes: 1024,
        rowCount: 44640,
        firstOpenTime: Date.UTC(2020, 0, 1),
        lastCloseTime: Date.UTC(2020, 1, 1) - 1,
      }),
    );
    const manifest = await database.query<{ row_count: number; symbol: string }>(
      'SELECT row_count, symbol FROM archive_files WHERE file_sha256 = $1',
      ['integration-hash'],
    );
    expect(manifest.rows[0]?.row_count).toBe(44640);
    expect(manifest.rows[0]?.symbol).toBe('BTCUSDT');
  });

  it('reserves, settles and caps the daily LLM ledger in Postgres', async () => {
    const database = requireValue(pool, 'pool');
    const day = '2026-12-07';
    await database.query('DELETE FROM daily_llm_cost WHERE day = $1::date', [day]);
    await database.query('DELETE FROM llm_usage WHERE investigation_id = $1', ['inv-ledger']);

    const store = new PostgresUsageStore(database, () => new Date(`${day}T12:00:00.000Z`));

    await expect(store.reserve(0.05, 0.1)).resolves.toBe(true);
    await expect(store.reserve(0.06, 0.1)).resolves.toBe(false);

    await store.commit(0.05, {
      callId: 'call-ledger-1',
      investigationId: 'inv-ledger',
      node: 'anomaly_investigator',
      provider: 'gemini',
      model: 'configured-model',
      inputTokens: 1000,
      outputTokens: 500,
      costUsd: 0.00155,
      latencyMs: 250,
      createdAt: `${day}T12:00:01.000Z`,
    });

    const ledger = await database.query<{ cost_usd: string }>(
      'SELECT cost_usd FROM daily_llm_cost WHERE day = $1::date',
      [day],
    );
    expect(Number(ledger.rows[0]?.cost_usd)).toBeCloseTo(0.00155, 8);

    const usage = await database.query<{ cost_usd: string; input_tokens: number }>(
      'SELECT cost_usd, input_tokens FROM llm_usage WHERE call_id = $1',
      ['call-ledger-1'],
    );
    expect(usage.rows).toHaveLength(1);
    expect(Number(usage.rows[0]?.cost_usd)).toBeCloseTo(0.00155, 8);
    expect(usage.rows[0]?.input_tokens).toBe(1000);

    // Settlement is idempotent for the same call id and cannot double count.
    await store.commit(0.05, {
      callId: 'call-ledger-1',
      investigationId: 'inv-ledger',
      node: 'anomaly_investigator',
      provider: 'gemini',
      model: 'configured-model',
      inputTokens: 1000,
      outputTokens: 500,
      costUsd: 0.00155,
      latencyMs: 250,
      createdAt: `${day}T12:00:01.000Z`,
    });
    const rows = await database.query<{ count: string }>(
      'SELECT count(*)::text AS count FROM llm_usage WHERE investigation_id = $1',
      ['inv-ledger'],
    );
    expect(rows.rows[0]?.count).toBe('1');

    const afterRetry = await database.query<{ cost_usd: string }>(
      'SELECT cost_usd FROM daily_llm_cost WHERE day = $1::date',
      [day],
    );
    expect(Number(afterRetry.rows[0]?.cost_usd)).toBeCloseTo(0.00155, 8);

    // A second reservation is released in full, leaving only the settled cost.
    await expect(store.reserve(0.05, 0.1)).resolves.toBe(true);
    await store.release(0.05);
    const released = await database.query<{ cost_usd: string }>(
      'SELECT cost_usd FROM daily_llm_cost WHERE day = $1::date',
      [day],
    );
    expect(Number(released.rows[0]?.cost_usd)).toBeCloseTo(0.00155, 8);

    await database.query('DELETE FROM daily_llm_cost WHERE day = $1::date', [day]);
    await database.query('DELETE FROM llm_usage WHERE investigation_id = $1', ['inv-ledger']);
  });

  it('caches news results and enforces the daily credit cap in Postgres', async () => {
    const database = requireValue(pool, 'pool');
    const day = '2026-12-07';
    await database.query('DELETE FROM news_cache WHERE query_key = $1', ['integration news']);
    await database.query('DELETE FROM news_credit_usage WHERE day = $1::date', [day]);

    const cache = new PostgresNewsCache(database);
    const key = {
      provider: 'tavily' as const,
      query: 'Integration   News',
      windowStart: `${day}T00:00:00.000Z`,
      windowEnd: `${day}T12:00:00.000Z`,
    };
    const entry = {
      articles: [
        {
          title: 'Exchange halts withdrawals',
          url: 'https://news.example/integration',
          domain: 'news.example',
          publishedAt: `${day}T09:00:00.000Z`,
          dateResolution: 'time' as const,
          snippet: 'BTC traders react.',
        },
      ],
      droppedUnverified: 1,
      fetchedAt: `${day}T12:01:00.000Z`,
      reason: null,
    };

    expect(await cache.get(key, new Date(`${day}T12:05:00.000Z`))).toBeNull();
    await cache.put(key, entry, 60, new Date(`${day}T12:00:00.000Z`));
    expect(await cache.get(key, new Date(`${day}T12:00:30.000Z`))).toEqual(entry);
    expect(await cache.get(key, new Date(`${day}T12:01:01.000Z`))).toBeNull();

    await cache.put(key, entry, null, new Date(`${day}T12:00:00.000Z`));
    expect(await cache.get(key, new Date('2030-01-01T00:00:00.000Z'))).toEqual(entry);

    const credits = new PostgresNewsCreditLedger(database);
    const at = new Date(`${day}T12:00:00.000Z`);
    expect(await credits.reserve(1, 2, at)).toBe(true);
    expect(await credits.reserve(1, 2, at)).toBe(true);
    expect(await credits.reserve(1, 2, at)).toBe(false);
    await credits.release(1, at);
    expect(await credits.reserve(1, 2, at)).toBe(true);

    await database.query('DELETE FROM news_cache WHERE query_key = $1', ['integration news']);
    await database.query('DELETE FROM news_credit_usage WHERE day = $1::date', [day]);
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

  it('runs the deterministic tools against real Postgres rows', async () => {
    const database = requireValue(pool, 'pool');
    const config = loadConfig({ path: configPath });
    const alertAt = Date.parse('2022-11-09T12:00:00.000Z');
    const episodeAt = Date.parse('2022-05-10T00:00:00.000Z');

    await database.query(
      `INSERT INTO detector_configs (version, params, created_at)
       VALUES ('tools-cfg', $1::jsonb, '2022-01-01T00:00:00Z')
       ON CONFLICT (version) DO NOTHING`,
      [JSON.stringify({ elevatedZ: config.detector.elevatedZ, highZ: config.detector.highZ })],
    );
    await database.query(
      `INSERT INTO threshold_proposals
         (id, investigation_id, created_at, base_config_version, proposed, rationale, evidence, status)
       VALUES ('tools-proposal', 'tools-investigation', '2022-11-01T00:00:00Z', 'tools-cfg',
               $1::jsonb, 'Tools integration fixture.', '[]'::jsonb, 'pending')
       ON CONFLICT (id) DO NOTHING`,
      [JSON.stringify({ elevatedZ: 3.1 })],
    );

    const candle = async (at: number, close: number) => {
      await database.query(
        `INSERT INTO candles
           (symbol, ts, open_time, close_time, open, high, low, close, volume, quote_volume, trades, source)
         VALUES ('BTCUSDT', $1::timestamptz, $2, $3, $4, $4, $4, $4, 1, 1000, 10, 'replay')
         ON CONFLICT (symbol, ts) DO NOTHING`,
        [new Date(at).toISOString(), at, at + 59_999, close],
      );
    };
    await candle(episodeAt, 100);
    await candle(episodeAt + 60 * 60_000, 101);
    await candle(episodeAt + 4 * 60 * 60_000, 98);
    await candle(episodeAt + 24 * 60 * 60_000, 105);
    await candle(Date.parse('2022-11-09T11:00:00.000Z'), 100);
    await candle(alertAt, 102);

    const volatility = async (
      at: number,
      close: number,
      vol15m: number,
      z: number,
      volumeRatio: number,
      tier: 'Normal' | 'Elevated' | 'High',
    ) => {
      await database.query(
        `INSERT INTO volatility
           (symbol, ts, open_time, close, vol_5m, vol_15m, vol_1h, vol_24h, ewma, parkinson,
            volume_ratio, baseline_mean, baseline_std, z, percentile, tier, in_episode,
            warming_up, gap_minutes, config_version, source)
         VALUES ('BTCUSDT', $1::timestamptz, $2, $3, $4, $4, $4, $4, $4, $4,
                 $5, 0.001, 0.0005, $6, 99, $7, $8, false, 0, 'tools-cfg', 'replay')
         ON CONFLICT (symbol, ts) DO NOTHING`,
        [new Date(at).toISOString(), at, close, vol15m, volumeRatio, z, tier, tier !== 'Normal'],
      );
    };
    await volatility(episodeAt, 100, 0.003, 5, 2, 'High');
    await volatility(Date.parse('2022-11-09T11:45:00.000Z'), 100, 0.002, 3, 1, 'Elevated');
    await volatility(alertAt, 102, 0.004, 6, 3, 'High');

    await database.query(
      `INSERT INTO alerts
         (alert_id, type, symbol, tier, episode_start, ts, vol_15m, baseline_mean, baseline_std,
          z, reason, config_version, detector_version, source)
       VALUES ('tools-alert-1', 'open', 'BTCUSDT', 'High', '2022-11-09T11:45:00Z',
               $1::timestamptz, 0.004, 0.001, 0.0005, 6, 'High volatility', 'tools-cfg', '1.0.0', 'replay')
       ON CONFLICT (alert_id, type) DO NOTHING`,
      [new Date(alertAt).toISOString()],
    );
    await database.query(
      `INSERT INTO episodes (alert_id, symbol, tier, max_tier, started_at, last_alert_at, closed_at, source)
       VALUES ('tools-alert-1', 'BTCUSDT', 'High', 'High', '2022-11-09T11:45:00Z',
               $1::timestamptz, NULL, 'replay')
       ON CONFLICT (alert_id) DO NOTHING`,
      [new Date(alertAt).toISOString()],
    );
    await database.query(
      `INSERT INTO episodes (alert_id, symbol, tier, max_tier, started_at, last_alert_at, closed_at, source)
       VALUES ('tools-ep-1', 'BTCUSDT', 'Elevated', 'High', '2022-05-10T00:00:00Z',
               '2022-05-10T05:00:00Z', '2022-05-10T06:00:00Z', 'replay')
       ON CONFLICT (alert_id) DO NOTHING`,
    );

    await database.query(
      `INSERT INTO investigations
         (investigation_id, alert_id, symbol, created_at, risk_level, risk_score,
          headline, report, source, inserted_at)
       VALUES
         ('tools-past-investigation', 'tools-past-alert', 'BTCUSDT',
          '2022-11-08T00:00:00Z', 'High', 80, 'Past headline', '{}'::jsonb, 'replay',
          '2022-11-08T01:00:00Z'),
         ('tools-future-investigation', 'tools-future-alert', 'BTCUSDT',
          '2022-11-10T00:00:00Z', 'High', 80, 'Future headline', '{}'::jsonb, 'replay',
          '2022-11-10T01:00:00Z')
       ON CONFLICT (investigation_id) DO NOTHING`,
    );

    const ctx = {
      db: database,
      config,
      alert: {
        alertId: 'tools-alert-1',
        symbol: 'BTCUSDT' as const,
        ts: new Date(alertAt).toISOString(),
        tier: 'High' as const,
        episodeStart: '2022-11-09T11:45:00.000Z',
        source: 'replay' as const,
      },
    };

    const alert = await executeTool(getAlertContextTool, {}, ctx);
    expect(alert.ok).toBe(true);
    expect(alert.output).toMatchObject({
      alertId: 'tools-alert-1',
      tier: 'High',
      z: 6,
      episode: { alertId: 'tools-alert-1', closedAt: null },
    });

    const snapshot = await executeTool(getDetectorSnapshotTool, {}, ctx);
    expect(snapshot.output).toMatchObject({ available: true, vol15m: 0.004, z: 6 });

    const returns = await executeTool(getReturnsMultiHorizonTool, { horizons: [60] }, ctx);
    expect(returns.output).toMatchObject({
      horizons: [{ minutes: 60, returnFraction: 0.02, fromClose: 100, toClose: 102 }],
    });

    const analogues = await executeTool(findSimilarEpisodesTool, { limit: 3 }, ctx);
    expect(analogues.output).toMatchObject({
      insufficientHistory: true,
      analogues: [
        {
          episodeId: 'tools-ep-1',
          durationMinutes: 360,
          forwardReturns: { h1: 0.01, h4: -0.02, h24: 0.05 },
        },
      ],
    });

    const risk = await executeTool(
      riskScoreTool,
      { z: 6, volumeRatio: 3, peerCount: 0, analogueSeverity: 0 },
      ctx,
    );
    expect(risk.output).toMatchObject({ score: 61, level: 'Medium' });

    const thresholds = await executeTool(getThresholdConfigTool, {}, ctx);
    expect(thresholds.output).toMatchObject({
      active: { version: 'tools-cfg' },
      proposals: [{ id: 'tools-proposal', status: 'pending' }],
    });

    const recall = await executeTool(recallPastInvestigationsTool, {}, ctx);
    expect(recall.output).toMatchObject({
      count: 1,
      matches: [{ investigationId: 'tools-past-investigation' }],
    });
  });

  it('enforces a SELECT-only role and statement timeout for tool connections', async () => {
    const database = requireValue(pool, 'pool');
    const host = requireValue(timescale, 'timescale').getHost();
    const port = requireValue(timescale, 'timescale').getMappedPort(5432);
    const role = 'vs_tool_ro_test';

    const dropRole = async () => {
      const exists = await database.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
      if (exists.rowCount) {
        await database.query(`DROP OWNED BY ${role}`);
        await database.query(`DROP ROLE ${role}`);
      }
    };
    await dropRole();
    await ensureReadOnlyRole(database, { role, password: 'ro-secret' });

    const roleUrl = `postgres://${role}:ro-secret@${host}:${port}/volsentry`;
    const adminUrl = `postgres://volsentry:volsentry_dev@${host}:${port}/volsentry`;

    const toolDb = createToolDatabase({ connectionString: roleUrl, statementTimeoutMs: 300 });
    try {
      await toolDb.verify();
      const readable = await toolDb.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM candles',
      );
      expect(Number(readable.rows[0]?.count)).toBeGreaterThan(0);

      await expect(
        toolDb.query(
          `INSERT INTO candles
             (symbol, ts, open_time, close_time, open, high, low, close, volume, quote_volume, trades, source)
           VALUES ('BTCUSDT', '2030-01-01T00:00:00Z', 1, 2, 1, 1, 1, 1, 1, 1, 1, 'replay')`,
        ),
      ).rejects.toThrow(/read-only/);

      await expect(toolDb.query('SELECT pg_sleep(2)')).rejects.toThrow(/statement timeout/);
    } finally {
      await toolDb.close();
    }

    // The role's grants deny writes even if a caller turns read-only mode off.
    const rolePool = new Pool({ connectionString: roleUrl });
    try {
      await rolePool.query('SET default_transaction_read_only = off');
      await expect(
        rolePool.query(
          `INSERT INTO candles
             (symbol, ts, open_time, close_time, open, high, low, close, volume, quote_volume, trades, source)
           VALUES ('BTCUSDT', '2030-01-01T00:00:00Z', 1, 2, 1, 1, 1, 1, 1, 1, 1, 'replay')`,
        ),
      ).rejects.toThrow(/permission denied/);
    } finally {
      await rolePool.end();
    }

    // verify() fails closed when the pool is pointed at the writable superuser.
    const writable = createToolDatabase({ connectionString: adminUrl, statementTimeoutMs: 300 });
    try {
      await expect(writable.verify()).rejects.toThrow(/superuser/);
    } finally {
      await writable.close();
    }

    await dropRole();
  });

  it('persists plans, model-step traces and handoffs, and resumes on a Postgres checkpointer', async () => {
    const database = requireValue(pool, 'pool');
    const host = requireValue(timescale, 'timescale').getHost();
    const port = requireValue(timescale, 'timescale').getMappedPort(5432);
    const url = `postgres://volsentry:volsentry_dev@${host}:${port}/volsentry`;
    const investigationId = 'it-graph-alert-1';

    const saver = PostgresSaver.fromConnString(url);
    await saver.setup();

    const alert: AlertSignal = {
      alertId: investigationId,
      alertType: 'open',
      symbol: 'BTCUSDT',
      tier: 'High',
      ts: '2022-11-09T12:00:00.000Z',
      episodeStart: '2022-11-09T11:45:00.000Z',
      z: 6,
    };

    const finding = (agent: AgentId, confidence = 0.8) => ({
      agent,
      summary: `${agent} summary`,
      confidence,
      evidence: [{ tool: 'get_vol_stats', claim: 'measured' }],
      toolCalls: [],
    });

    const outcome = (agent: AgentId, signal: string, confidence = 0.8): SpecialistOutcome => ({
      finding: finding(agent, confidence),
      signal,
      steps: [
        {
          toolCalls: [
            {
              toolCallId: `${agent}-call-1`,
              toolName: 'get_vol_stats',
              input: { symbol: 'BTCUSDT' },
              output: { z: 6 },
            },
          ],
          usage: { inputTokens: 10, outputTokens: 5 },
        },
      ],
      usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.0001 },
      provider: 'gemini',
      model: 'test-model',
    });

    const specialist: SpecialistRunner = async (request) => {
      if (request.agent === 'anomaly_investigator') {
        return outcome('anomaly_investigator', 'significant', 0.9);
      }
      if (request.agent === 'market_analyst') {
        return outcome('market_analyst', 'not_significant', 0.8);
      }
      return outcome(request.agent, 'neutral');
    };

    const deps: InvestigationGraphDeps = {
      specialist,
      plans: new PostgresPlanStore(database),
      traces: new PostgresTraceStore(database),
      handoffs: new PostgresHandoffStore(database),
      routing: { marketElevatedVolumeRatio: 2, systemicPeerCount: 2 },
      risk: {
        weights: { z: 0.45, volume: 0.25, peers: 0.2, analogue: 0.1 },
        bands: { medium: 40, high: 65, critical: 85 },
        highZ: 5,
        peerDenominator: 2,
      },
      guardrails: { groundednessTolerance: 0.01, maxRiskAdjustment: 15 },
      policyVersion: 'integration-test',
      now: () => new Date('2026-12-08T00:00:00.000Z'),
      shortCircuitConfidence: 0.75,
      conflictConfidence: 0.6,
    };

    const graph = buildInvestigationGraph(deps, saver);
    try {
      const state = await runInvestigation(
        graph,
        {
          alert,
          signals: { volumeRatio: 1, elevatedPeers: 0, newsConfigured: true },
          trigger: 'alert',
        },
        'it-thread-conflict',
      );
      expect(state.rechecks).toBe(1);

      const plans = await database.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM agent_plans WHERE investigation_id = $1',
        [investigationId],
      );
      expect(plans.rows[0]?.count).toBe('1');

      const traces = await database.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM agent_traces WHERE investigation_id = $1',
        [investigationId],
      );
      // Four specialists plus the one re-check.
      expect(traces.rows[0]?.count).toBe('5');

      const traceRow = await database.query<{ name: string; tokens: string; hashed: boolean }>(
        `SELECT tool_calls->0->>'name' AS name,
                tool_calls->0->>'inputTokens' AS tokens,
                (tool_calls->0->>'outputHash') <> '' AS hashed
           FROM agent_traces
          WHERE investigation_id = $1
          LIMIT 1`,
        [investigationId],
      );
      expect(traceRow.rows[0]).toMatchObject({ name: 'get_vol_stats', tokens: '10', hashed: true });

      const handoffs = await database.query<{ status: string; depth: number; to_agent: string }>(
        'SELECT status, depth, to_agent FROM handoffs WHERE investigation_id = $1',
        [investigationId],
      );
      expect(handoffs.rows).toEqual([
        { status: 'completed', depth: 1, to_agent: 'market_analyst' },
      ]);

      // Simulated crash: the Supervisor checkpoint must let a second graph finish.
      const resumeId = 'it-graph-alert-2';
      let crash = true;
      const crashing: SpecialistRunner = async (request) => {
        if (request.agent === 'anomaly_investigator') {
          return outcome('anomaly_investigator', 'significant');
        }
        if (request.agent === 'market_analyst') {
          return outcome('market_analyst', 'supports');
        }
        return outcome(request.agent, 'neutral');
      };
      const resumeDeps: InvestigationGraphDeps = {
        ...deps,
        specialist: crashing,
        // Crash after the node ran but before its trace was stored.
        traces: {
          async save(trace) {
            if (crash) {
              crash = false;
              throw new Error('simulated crash');
            }
            await deps.traces.save(trace);
          },
        },
      };
      const resumeGraph = buildInvestigationGraph(resumeDeps, saver);
      const resumeAlert: AlertSignal = { ...alert, alertId: resumeId };

      await expect(
        runInvestigation(
          resumeGraph,
          {
            alert: resumeAlert,
            signals: { volumeRatio: 1, elevatedPeers: 0, newsConfigured: true },
            trigger: 'alert',
          },
          'it-thread-resume',
        ),
      ).rejects.toThrow('simulated crash');

      const resumed = await resumeInvestigation(resumeGraph, 'it-thread-resume');
      expect(resumed.status).toBe('completed');
      expect(resumed.risk).not.toBeNull();

      const resumePlans = await database.query<{ count: string }>(
        'SELECT count(*)::text AS count FROM agent_plans WHERE investigation_id = $1',
        [resumeId],
      );
      expect(resumePlans.rows[0]?.count).toBe('1');

      await saver.deleteThread('it-thread-conflict');
      await saver.deleteThread('it-thread-resume');
    } finally {
      await saver.end();
    }
  });
});
