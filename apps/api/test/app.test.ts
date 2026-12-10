import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '@volsentry/config';
import { buildApp } from '../src/app.js';
import type { PipelineMonitor } from '../src/pipeline.js';
import type { Queryable } from '../src/queries.js';
import type { StreamHub } from '../src/stream.js';

const now = '2026-10-01T00:00:59.999Z';

const volatilityRow = {
  symbol: 'BTCUSDT',
  ts: now,
  close: 83_578.01,
  vol_5m: 0.001,
  vol_15m: 0.002,
  vol_1h: 0.003,
  vol_24h: 0.004,
  ewma: 0.002,
  parkinson: 0.002,
  volume_ratio: 1.5,
  baseline_mean: 0.002,
  baseline_std: 0.001,
  z: 3,
  percentile: 97,
  tier: 'High',
  in_episode: true,
  warming_up: false,
  gap_minutes: 0,
  source: 'live',
};

const alertRow = {
  alert_id: 'BTCUSDT-1',
  type: 'open',
  symbol: 'BTCUSDT',
  tier: 'High',
  episode_start: now,
  ts: now,
  vol_15m: 0.002,
  baseline_mean: 0.002,
  baseline_std: 0.001,
  z: 3,
  reason: 'High volatility',
  config_version: 'abc',
  detector_version: '1.0.0',
  source: 'live',
  total: '1',
};

const report = {
  schemaVersion: '1.0',
  investigationId: 'inv-1',
  alertId: 'BTCUSDT-1',
  symbol: 'BTCUSDT',
  trigger: 'alert',
  createdAt: now,
  headline: 'Volatility spike',
  risk: {
    level: 'High',
    score: 70,
    deterministic: 70,
    adjustment: 0,
    justification: 'Deterministic score from detector evidence.',
  },
  executiveSummary: 'Short-lived volatility spike.',
  findings: [],
  analogues: [],
  sources: [],
  recommendedActions: [],
  thresholdProposal: null,
  route: {
    mandatory: ['anomaly_investigator', 'risk_assessor', 'reporter'],
    selected: ['anomaly_investigator', 'risk_assessor', 'reporter'],
    llmAdditions: [],
    shortCircuited: true,
    rechecks: 0,
  },
  trace: [],
  groundedness: { score: 1, checkedNumbers: 0, ungroundedNumbers: [] },
  degradedFlags: [],
  usage: { tokens: 0, costUsd: 0 },
  durationMs: 12,
};

const proposalRow = {
  id: 'p1',
  investigation_id: 'inv-1',
  created_at: now,
  base_config_version: 'abc',
  proposed: { elevatedZ: 2.5, highZ: 4, exitZ: 1.5, cooldownMinutes: 30 },
  rationale: 'Reduce false positives',
  evidence: ['https://example.com/evidence'],
  status: 'pending',
  decided_at: null,
  decided_by: null,
};

const eventRow = {
  event_id: 1,
  investigation_id: 'inv-1',
  seq: 0,
  event_type: 'plan_created',
  node: 'supervisor',
  summary: 'The plan was written.',
  payload: {
    alertId: 'BTCUSDT-1',
    symbol: 'BTCUSDT',
    stage: 'planned',
    degraded: false,
  },
  ts: now,
};

const runningRow = {
  investigation_id: 'inv-1',
  alert_id: 'BTCUSDT-1',
  symbol: 'BTCUSDT',
  started_at: now,
  stage: 'specialist_started',
  summary: 'Anomaly investigator started.',
};

function database(): Queryable {
  return {
    async query<T>(text: string, values?: readonly unknown[]) {
      if (text.includes('UPDATE threshold_proposals')) {
        return {
          rows: [
            { ...proposalRow, status: 'approved', decided_at: now, decided_by: 'tester' },
          ] as T[],
        };
      }
      if (text.includes('FROM alerts') && text.includes('WHERE alert_id = $1')) {
        return { rows: (values?.[0] === 'BTCUSDT-1' ? [alertRow] : []) as T[] };
      }
      if (text.includes('count(*) OVER()') && text.includes('FROM alerts')) {
        return { rows: [alertRow] as T[] };
      }
      if (text.includes('INSERT INTO investigation_requests')) return { rows: [] as T[] };
      if (text.includes('FROM volatility')) return { rows: [volatilityRow] as T[] };
      if (text.includes('FROM candles')) {
        return {
          rows: [
            {
              symbol: 'BTCUSDT',
              open_time: 1,
              close_time: 2,
              open: 1,
              high: 2,
              low: 1,
              close: 1.5,
              volume: 10,
              quote_volume: 15,
              trades: 3,
              source: 'archive',
            },
          ] as T[],
        };
      }
      if (text.includes('FROM episodes')) return { rows: [] as T[] };
      if (text.includes('FROM investigations')) {
        if (values?.[0] === 'does-not-exist') return { rows: [] as T[] };
        return {
          rows: [
            {
              investigation_id: 'inv-1',
              alert_id: 'BTCUSDT-1',
              symbol: 'BTCUSDT',
              created_at: now,
              risk_level: 'High',
              risk_score: 70,
              headline: 'Volatility spike',
              source: 'live',
              inserted_at: now,
              report,
              total: '1',
            },
          ] as T[],
        };
      }
      if (text.includes('FROM threshold_proposals')) return { rows: [proposalRow] as T[] };
      // The running list is a CTE over the stored events; it has to be
      // answered before the plain event read.
      if (text.includes('WITH latest AS')) return { rows: [runningRow] as T[] };
      if (text.includes('FROM investigation_events')) {
        if (values?.[0] === 'does-not-exist') return { rows: [] as T[] };
        return { rows: [eventRow] as T[] };
      }
      return { rows: [] as T[] };
    },
  };
}

function stream(): StreamHub {
  return {
    async start() {},
    addClient() {
      return () => undefined;
    },
    broadcast() {},
    stats() {
      return { clients: 0, received: 0, sent: 0, dropped: 0, kafka: 'ok', lastError: null };
    },
    async close() {},
  };
}

function pipeline(): PipelineMonitor {
  return {
    async snapshot() {
      return {
        generatedAt: now,
        database: { status: 'ok', latencyMs: 1 },
        broker: { status: 'ok', brokers: ['localhost:9092'], error: null },
        groups: [],
        topics: [],
        services: [],
        freshness: [],
      };
    },
    async close() {},
  };
}

async function app(adminToken?: string) {
  const base = loadConfig();
  const config = { ...base, api: { ...base.api, adminToken } };
  return buildApp({
    config,
    db: database(),
    stream: stream(),
    pipeline: pipeline(),
    logger: pino({ level: 'silent' }),
  });
}

describe('read API', () => {
  it('serves health, live state, candles and volatility', async () => {
    const server = await app();
    try {
      const health = await server.inject({ method: 'GET', url: '/healthz' });
      expect(health.statusCode).toBe(200);
      expect(health.json()).toMatchObject({ status: 'ok', database: 'ok', kafka: 'ok' });

      const live = await server.inject({ method: 'GET', url: '/api/live' });
      expect(live.statusCode).toBe(200);
      expect(live.json().latest[0].symbol).toBe('BTCUSDT');

      const candles = await server.inject({
        method: 'GET',
        url: '/api/candles?symbol=BTCUSDT&limit=2',
      });
      expect(candles.statusCode).toBe(200);
      expect(candles.json().rows[0].source).toBe('archive');

      const volatility = await server.inject({
        method: 'GET',
        url: '/api/volatility?symbols=BTCUSDT&bucket=15',
      });
      expect(volatility.statusCode).toBe(200);
      expect(volatility.json().bucketMinutes).toBe(15);
    } finally {
      await server.close();
    }
  });

  it('serves alerts, episodes, investigations and thresholds', async () => {
    const server = await app();
    try {
      const alerts = await server.inject({ method: 'GET', url: '/api/alerts?type=open' });
      expect(alerts.statusCode).toBe(200);
      expect(alerts.json()).toMatchObject({ total: 1, rows: [{ alertId: 'BTCUSDT-1' }] });

      const investigations = await server.inject({ method: 'GET', url: '/api/investigations' });
      expect(investigations.statusCode).toBe(200);
      expect(investigations.json().rows[0].investigationId).toBe('inv-1');

      const detail = await server.inject({
        method: 'GET',
        url: '/api/investigations/inv-1',
      });
      expect(detail.statusCode).toBe(200);
      expect(detail.json().report.risk.score).toBe(70);
      expect(detail.json().plans).toEqual([]);
      expect(detail.json().traces).toEqual([]);
      expect(detail.json().handoffs).toEqual([]);

      const missing = await server.inject({
        method: 'GET',
        url: '/api/investigations/does-not-exist',
      });
      expect(missing.statusCode).toBe(404);

      const thresholds = await server.inject({ method: 'GET', url: '/api/thresholds' });
      expect(thresholds.statusCode).toBe(200);
      expect(thresholds.json().proposals[0].id).toBe('p1');
    } finally {
      await server.close();
    }
  });

  it('serves the progress events of one investigation', async () => {
    const server = await app();
    try {
      const events = await server.inject({
        method: 'GET',
        url: '/api/investigations/inv-1/events',
      });
      expect(events.statusCode).toBe(200);
      expect(events.json().investigationId).toBe('inv-1');
      expect(events.json().events[0]).toMatchObject({
        seq: 0,
        eventId: 1,
        type: 'plan_created',
        node: 'supervisor',
        summary: 'The plan was written.',
        alertId: 'BTCUSDT-1',
        symbol: 'BTCUSDT',
      });
    } finally {
      await server.close();
    }
  });

  it('answers 404 when neither events nor a report exist', async () => {
    const server = await app();
    try {
      const events = await server.inject({
        method: 'GET',
        url: '/api/investigations/does-not-exist/events',
      });
      expect(events.statusCode).toBe(404);
    } finally {
      await server.close();
    }
  });

  it('lists the investigations that are still running', async () => {
    const server = await app();
    try {
      const running = await server.inject({ method: 'GET', url: '/api/investigations/running' });
      expect(running.statusCode).toBe(200);
      expect(running.json().rows[0]).toMatchObject({
        investigationId: 'inv-1',
        symbol: 'BTCUSDT',
        stage: 'specialist_started',
      });
    } finally {
      await server.close();
    }
  });

  it('rejects invalid filters', async () => {
    const server = await app();
    try {
      const bad = await server.inject({ method: 'GET', url: '/api/candles?symbol=DOGEUSDT' });
      expect(bad.statusCode).toBe(400);
    } finally {
      await server.close();
    }
  });

  it('publishes the OpenAPI document and docs page', async () => {
    const server = await app();
    try {
      const spec = await server.inject({ method: 'GET', url: '/openapi.json' });
      expect(spec.statusCode).toBe(200);
      expect(spec.json().paths['/api/live']).toBeDefined();

      const docs = await server.inject({ method: 'GET', url: '/docs' });
      expect(docs.statusCode).toBe(200);
      expect(docs.body).toContain('Volatility Sentinel API');
    } finally {
      await server.close();
    }
  });
});

describe('admin API', () => {
  it('fails closed when no admin token is configured', async () => {
    const server = await app();
    try {
      const response = await server.inject({
        method: 'POST',
        url: '/api/admin/threshold-proposals/p1/approve',
        payload: {},
      });
      expect(response.statusCode).toBe(503);
    } finally {
      await server.close();
    }
  });

  it('requires the bearer token', async () => {
    const server = await app('a'.repeat(32));
    try {
      const response = await server.inject({
        method: 'POST',
        url: '/api/admin/threshold-proposals/p1/approve',
        payload: {},
      });
      expect(response.statusCode).toBe(401);
    } finally {
      await server.close();
    }
  });

  it('records an approval and queues a manual investigation', async () => {
    const server = await app('a'.repeat(32));
    try {
      const approved = await server.inject({
        method: 'POST',
        url: '/api/admin/threshold-proposals/p1/approve',
        headers: { authorization: `Bearer ${'a'.repeat(32)}` },
        payload: { decidedBy: 'tester' },
      });
      expect(approved.statusCode).toBe(200);
      expect(approved.json().status).toBe('approved');

      const manual = await server.inject({
        method: 'POST',
        url: '/api/admin/investigations',
        headers: { authorization: `Bearer ${'a'.repeat(32)}` },
        payload: { alertId: 'BTCUSDT-1', requestedBy: 'tester' },
      });
      expect(manual.statusCode).toBe(202);
      expect(manual.json()).toMatchObject({
        alertId: 'BTCUSDT-1',
        alertType: 'open',
        symbol: 'BTCUSDT',
        requestedBy: 'tester',
        trigger: 'manual',
        source: 'live',
      });
    } finally {
      await server.close();
    }
  });

  it('returns 404 when a manual investigation names an unknown alert', async () => {
    const server = await app('a'.repeat(32));
    try {
      const response = await server.inject({
        method: 'POST',
        url: '/api/admin/investigations',
        headers: { authorization: `Bearer ${'a'.repeat(32)}` },
        payload: { alertId: 'unknown-alert' },
      });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: 'alert_not_found' });
    } finally {
      await server.close();
    }
  });
});
