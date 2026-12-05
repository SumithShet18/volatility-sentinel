import { describe, expect, it } from 'vitest';
import {
  mapAgentPlan,
  mapAgentTrace,
  mapAlert,
  mapCandle,
  mapEpisode,
  mapHandoff,
  mapInvestigationSummary,
  mapProposal,
  mapVolatilityPoint,
  pingDatabase,
  readAlerts,
  readCandles,
  readFreshness,
  readInvestigation,
  readProposals,
  readVolatility,
  type Queryable,
} from '../src/queries.js';

const volatilityRow = {
  symbol: 'BTCUSDT' as const,
  ts: '2026-10-01T00:00:59.999Z',
  close: '83578.01',
  vol_5m: '0.001',
  vol_15m: '0.002',
  vol_1h: null,
  vol_24h: null,
  ewma: '0.001',
  parkinson: '0.001',
  volume_ratio: '1.5',
  baseline_mean: '0.001',
  baseline_std: '0.0001',
  z: '2',
  percentile: '95',
  tier: 'Elevated' as const,
  in_episode: true,
  warming_up: false,
  gap_minutes: '0',
  source: 'live' as const,
};

const alertRow = {
  alert_id: 'BTCUSDT-1',
  type: 'open' as const,
  symbol: 'BTCUSDT' as const,
  tier: 'High' as const,
  episode_start: '2026-10-01T00:00:59.999Z',
  ts: '2026-10-01T00:00:59.999Z',
  vol_15m: '0.002',
  baseline_mean: null,
  baseline_std: null,
  z: '4',
  reason: 'High volatility',
  config_version: 'abc',
  detector_version: '1.0.0',
  source: 'live' as const,
};

const investigationReport = {
  schemaVersion: '1.0',
  investigationId: 'inv-1',
  alertId: 'BTCUSDT-1',
  symbol: 'BTCUSDT',
  trigger: 'alert',
  createdAt: '2026-10-01T00:00:59.999Z',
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
    shortCircuited: false,
    rechecks: 0,
  },
  trace: [],
  groundedness: { score: 1, checkedNumbers: 0, ungroundedNumbers: [] },
  degradedFlags: [],
  usage: { tokens: 0, costUsd: 0 },
  durationMs: 12,
};

function fakeDb(
  rows: Record<string, unknown[]>,
): Queryable & { calls: Array<{ text: string; values?: readonly unknown[] }> } {
  const calls: Array<{ text: string; values?: readonly unknown[] }> = [];
  return {
    calls,
    async query<T>(text: string, values?: readonly unknown[]) {
      calls.push({ text, values });
      if (text.includes('SELECT 1')) return { rows: [] as T[] };
      if (text.includes('time_bucket') || text.includes('FROM volatility')) {
        return { rows: (rows.volatility ?? []) as T[] };
      }
      if (text.includes('FROM candles')) return { rows: (rows.candles ?? []) as T[] };
      if (text.includes('FROM alerts')) return { rows: (rows.alerts ?? []) as T[] };
      if (text.includes('FROM episodes')) return { rows: (rows.episodes ?? []) as T[] };
      if (text.includes('FROM agent_plans')) return { rows: (rows.plans ?? []) as T[] };
      if (text.includes('FROM agent_traces')) return { rows: (rows.traces ?? []) as T[] };
      if (text.includes('FROM handoffs')) return { rows: (rows.handoffs ?? []) as T[] };
      if (text.includes('FROM investigations')) return { rows: (rows.investigations ?? []) as T[] };
      if (text.includes('FROM threshold_proposals')) {
        return { rows: (rows.proposals ?? []) as T[] };
      }
      return { rows: [] as T[] };
    },
  };
}

describe('row mappers', () => {
  it('maps a volatility row and converts bigint-like strings', () => {
    const point = mapVolatilityPoint(volatilityRow);
    expect(point.close).toBe(83578.01);
    expect(point.vol1h).toBeNull();
    expect(point.tier).toBe('Elevated');
    expect(point.inEpisode).toBe(true);
  });

  it('maps a candle row', () => {
    const candle = mapCandle({
      symbol: 'BTCUSDT',
      open_time: '1790812800000',
      close_time: 1_790_812_859_999,
      open: '1',
      high: '2',
      low: '0.5',
      close: '1.5',
      volume: '10',
      quote_volume: '15',
      trades: '3',
      source: 'archive',
    });
    expect(candle.openTime).toBe(1_790_812_800_000);
    expect(candle.trades).toBe(3);
    expect(candle.source).toBe('archive');
  });

  it('maps an alert row', () => {
    const alert = mapAlert(alertRow);
    expect(alert.alertId).toBe('BTCUSDT-1');
    expect(alert.baselineMean).toBeNull();
    expect(alert.vol15m).toBe(0.002);
  });

  it('maps an episode row', () => {
    const episode = mapEpisode({
      alert_id: 'e1',
      symbol: 'ETHUSDT',
      tier: 'Normal',
      max_tier: 'High',
      started_at: '2026-10-01T00:00:00.000Z',
      last_alert_at: '2026-10-01T01:00:00.000Z',
      closed_at: null,
      source: 'live',
    });
    expect(episode.closedAt).toBeNull();
    expect(episode.maxTier).toBe('High');
  });

  it('maps an investigation summary', () => {
    const summary = mapInvestigationSummary({
      investigation_id: 'inv-1',
      alert_id: 'a-1',
      symbol: 'SOLUSDT',
      created_at: '2026-10-01T00:00:00.000Z',
      risk_level: 'High',
      risk_score: '72',
      headline: 'Volatility spike',
      source: 'live',
      inserted_at: '2026-10-01T00:00:01.000Z',
    });
    expect(summary.riskScore).toBe(72);
    expect(summary.symbol).toBe('SOLUSDT');
  });

  it('validates a proposal against the shared schema', () => {
    const proposal = mapProposal({
      id: 'p1',
      investigation_id: 'inv-1',
      created_at: '2026-10-01T00:00:00.000Z',
      base_config_version: 'abc',
      proposed: {
        elevatedZ: 2.5,
        highZ: 4,
        exitZ: 1.5,
        cooldownMinutes: 30,
      },
      rationale: 'Loosen thresholds',
      evidence: ['https://example.com/evidence'],
      status: 'pending',
      decided_at: null,
      decided_by: null,
    });
    expect(proposal.status).toBe('pending');
    expect(proposal.proposed.highZ).toBe(4);
  });

  it('maps stored plans, detailed traces and handoffs', () => {
    const plan = mapAgentPlan({
      plan_id: 'plan-1',
      investigation_id: 'inv-1',
      created_at: '2026-10-01T00:00:00.000Z',
      revision: '0',
      selected_by: 'policy',
      goals: [
        {
          id: 'g1',
          description: 'Establish significance',
          priority: 1,
          status: 'planned',
        },
      ],
      specialists: ['anomaly_investigator', 'risk_assessor', 'reporter'],
      rationale: 'Mandatory route.',
      policy_version: 'policy-1',
    });
    expect(plan.revision).toBe(0);
    expect(plan.specialists).toContain('reporter');

    const trace = mapAgentTrace({
      trace_id: 'trace-1',
      investigation_id: 'inv-1',
      agent: 'anomaly_investigator',
      node: 'anomaly_investigator',
      started_at: '2026-10-01T00:00:01.000Z',
      duration_ms: '12',
      status: 'completed',
      tool_calls: [],
      llm_calls: '1',
      input_tokens: '100',
      output_tokens: '20',
      cost_usd: '0.0001',
      degraded: false,
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      error: null,
    });
    expect(trace.costUsd).toBeCloseTo(0.0001);
    expect(trace.provider).toBe('gemini');

    const handoff = mapHandoff({
      handoff_id: 'h1',
      investigation_id: 'inv-1',
      from_agent: 'anomaly_investigator',
      to_agent: 'market_analyst',
      reason: 'Need cross-asset context.',
      depth: '1',
      status: 'accepted',
      created_at: '2026-10-01T00:00:02.000Z',
    });
    expect(handoff.depth).toBe(1);
  });
});

describe('read queries', () => {
  it('reads raw volatility without bucketing', async () => {
    const db = fakeDb({ volatility: [volatilityRow] });
    const rows = await readVolatility(
      db,
      { symbols: ['BTCUSDT'], from: null, to: null, source: null },
      1,
      100,
    );
    expect(rows).toHaveLength(1);
    expect(db.calls[0]?.text).toContain('ORDER BY ts DESC');
    expect(db.calls[0]?.values).toEqual([['BTCUSDT'], null, null, null, 100]);
  });

  it('reads bucketed volatility with the bucket parameter', async () => {
    const db = fakeDb({ volatility: [volatilityRow] });
    await readVolatility(
      db,
      { symbols: null, from: new Date('2026-10-01T00:00:00.000Z'), to: null, source: 'live' },
      15,
      50,
    );
    expect(db.calls[0]?.text).toContain('time_bucket');
    expect(db.calls[0]?.values?.[4]).toBe(15);
    expect(db.calls[0]?.values?.[5]).toBe(50);
  });

  it('reads candles with a half-open source filter', async () => {
    const db = fakeDb({
      candles: [
        {
          symbol: 'BTCUSDT',
          open_time: 1,
          close_time: 2,
          open: 1,
          high: 1,
          low: 1,
          close: 1,
          volume: 1,
          quote_volume: 1,
          trades: 1,
          source: 'archive',
        },
      ],
    });
    const rows = await readCandles(db, {
      symbol: 'BTCUSDT',
      from: null,
      to: null,
      source: 'archive',
      limit: 10,
    });
    expect(rows).toHaveLength(1);
    expect(db.calls[0]?.values).toEqual(['BTCUSDT', null, null, 'archive', 10]);
  });

  it('reads paginated alerts and reports the window total', async () => {
    const db = fakeDb({ alerts: [{ ...alertRow, total: '3' }] });
    const result = await readAlerts(db, {
      symbols: null,
      type: 'open',
      from: null,
      to: null,
      source: null,
      limit: 10,
      offset: 0,
    });
    expect(result.total).toBe(3);
    expect(result.rows[0]?.type).toBe('open');
  });

  it('reads proposals filtered by status', async () => {
    const db = fakeDb({ proposals: [] });
    const rows = await readProposals(db, { status: 'pending', limit: 20 });
    expect(rows).toEqual([]);
    expect(db.calls[0]?.values).toEqual(['pending', 20]);
  });

  it('reads an investigation with its plan, trace, handoffs and proposal', async () => {
    const db = fakeDb({
      investigations: [
        {
          investigation_id: 'inv-1',
          alert_id: 'BTCUSDT-1',
          symbol: 'BTCUSDT',
          created_at: '2026-10-01T00:00:00.000Z',
          risk_level: 'High',
          risk_score: 70,
          headline: 'Volatility spike',
          source: 'live',
          inserted_at: '2026-10-01T00:00:01.000Z',
          report: investigationReport,
        },
      ],
      plans: [
        {
          plan_id: 'plan-1',
          investigation_id: 'inv-1',
          created_at: '2026-10-01T00:00:00.000Z',
          revision: 0,
          selected_by: 'policy',
          goals: [
            {
              id: 'g1',
              description: 'Establish significance',
              priority: 1,
              status: 'planned',
            },
          ],
          specialists: ['anomaly_investigator', 'risk_assessor', 'reporter'],
          rationale: 'Mandatory route.',
          policy_version: 'policy-1',
        },
      ],
      traces: [
        {
          trace_id: 'trace-1',
          investigation_id: 'inv-1',
          agent: 'reporter',
          node: 'reporter',
          started_at: '2026-10-01T00:00:02.000Z',
          duration_ms: 1,
          status: 'completed',
          tool_calls: [],
          llm_calls: 1,
          input_tokens: 10,
          output_tokens: 5,
          cost_usd: 0.00001,
          degraded: false,
          provider: null,
          model: null,
          error: null,
        },
      ],
      handoffs: [
        {
          handoff_id: 'h1',
          investigation_id: 'inv-1',
          from_agent: 'anomaly_investigator',
          to_agent: 'market_analyst',
          reason: 'Need cross-asset context.',
          depth: 1,
          status: 'accepted',
          created_at: '2026-10-01T00:00:02.000Z',
        },
      ],
      proposals: [
        {
          id: 'p1',
          investigation_id: 'inv-1',
          created_at: '2026-10-01T00:00:03.000Z',
          base_config_version: 'abc',
          proposed: { elevatedZ: 2.5, highZ: 4, exitZ: 1.5, cooldownMinutes: 30 },
          rationale: 'Loosen thresholds',
          evidence: ['https://example.com/evidence'],
          status: 'pending',
          decided_at: null,
          decided_by: null,
        },
      ],
    });

    const detail = await readInvestigation(db, 'inv-1');
    expect(detail?.report.headline).toBe('Volatility spike');
    expect(detail?.plan?.planId).toBe('plan-1');
    expect(detail?.traces[0]?.traceId).toBe('trace-1');
    expect(detail?.handoffs[0]?.handoffId).toBe('h1');
    expect(detail?.proposal?.id).toBe('p1');
  });

  it('returns null when the investigation does not exist', async () => {
    const db = fakeDb({});
    await expect(readInvestigation(db, 'missing')).resolves.toBeNull();
  });

  it('reports freshness for the requested symbols', async () => {
    const db = fakeDb({
      volatility: [
        {
          symbol: 'BTCUSDT',
          latest_volatility: '2026-10-01T00:00:59.999Z',
          latest_candle: null,
          latest_alert: null,
          volatility_rows: '1440',
          candle_rows: '0',
          alert_rows: '0',
        },
      ],
    });
    const rows = await readFreshness(db, ['BTCUSDT']);
    expect(rows[0]?.volatilityRows).toBe(1440);
    expect(rows[0]?.latestCandle).toBeNull();
  });
});

describe('database health', () => {
  it('reports ok with a latency measurement', async () => {
    const db = fakeDb({});
    await expect(pingDatabase(db)).resolves.toMatchObject({ status: 'ok' });
  });

  it('reports unavailable when the query fails', async () => {
    const db: Queryable = {
      async query() {
        throw new Error('connection refused');
      },
    };
    await expect(pingDatabase(db)).resolves.toEqual({ status: 'unavailable', latencyMs: null });
  });
});
