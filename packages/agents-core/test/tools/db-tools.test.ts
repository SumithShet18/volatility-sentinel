import { describe, expect, it } from 'vitest';
import {
  findSimilarEpisodesTool,
  getAlertContextTool,
  getBaselineDistributionTool,
  getCrossAssetCorrelationTool,
  getDetectorSnapshotTool,
  getRecentAlertsTool,
  getReturnsMultiHorizonTool,
  getThresholdConfigTool,
  getVolStatsTool,
  getVolumeSurgeTool,
  executeTool,
  recallPastInvestigationsTool,
  riskScoreTool,
} from '../../src/tools/index.js';
import { defaultAlert, scriptedDb, toolContext } from '../helpers/tool-context.js';

describe('get_alert_context', () => {
  it('maps the alert and its episode', async () => {
    const db = scriptedDb([
      {
        rows: [
          {
            alert_id: 'BTCUSDT-open-1',
            type: 'open',
            symbol: 'BTCUSDT',
            tier: 'High',
            episode_start: new Date('2022-11-08T12:00:00.000Z'),
            ts: new Date('2022-11-09T12:00:00.000Z'),
            vol_15m: 0.004,
            baseline_mean: 0.001,
            baseline_std: 0.0005,
            z: 6,
            reason: 'High volatility',
            config_version: 'cfg-1',
            detector_version: '1.0.0',
            source: 'replay',
            episode_alert_id: 'BTCUSDT-open-1',
            episode_symbol: 'BTCUSDT',
            episode_tier: 'High',
            episode_max_tier: 'High',
            episode_started_at: new Date('2022-11-08T12:00:00.000Z'),
            episode_last_alert_at: new Date('2022-11-09T12:00:00.000Z'),
            episode_closed_at: null,
            episode_source: 'replay',
          },
        ],
      },
    ]);
    const ctx = toolContext(db);

    const result = await getAlertContextTool.run({}, ctx);

    expect(db.calls[0]?.values).toEqual(['BTCUSDT-open-1', defaultAlert.ts]);
    expect(result).toMatchObject({
      alertId: 'BTCUSDT-open-1',
      type: 'open',
      tier: 'High',
      z: 6,
      episode: { maxTier: 'High', closedAt: null },
    });
    expect(result.episode?.alertId).toBe('BTCUSDT-open-1');
  });

  it('falls back to the alert fields when an episode row omits them', async () => {
    const db = scriptedDb([
      {
        rows: [
          {
            alert_id: 'BTCUSDT-open-1',
            type: 'open',
            symbol: 'BTCUSDT',
            tier: 'High',
            episode_start: new Date('2022-11-08T12:00:00.000Z'),
            ts: new Date('2022-11-09T12:00:00.000Z'),
            vol_15m: 0.004,
            baseline_mean: 0.001,
            baseline_std: 0.0005,
            z: 6,
            reason: 'High volatility',
            config_version: 'cfg-1',
            detector_version: '1.0.0',
            source: 'replay',
            episode_alert_id: 'BTCUSDT-open-1',
            episode_symbol: null,
            episode_tier: null,
            episode_max_tier: null,
            episode_started_at: null,
            episode_last_alert_at: null,
            episode_closed_at: null,
            episode_source: null,
          },
        ],
      },
    ]);

    const result = await getAlertContextTool.run({}, toolContext(db));

    expect(result.episode).toEqual({
      alertId: 'BTCUSDT-open-1',
      symbol: 'BTCUSDT',
      tier: 'High',
      maxTier: 'High',
      startedAt: '2022-11-08T12:00:00.000Z',
      lastAlertAt: '2022-11-09T12:00:00.000Z',
      closedAt: null,
      source: 'replay',
    });
  });

  it('accepts an explicit alert id and returns a null episode', async () => {
    const db = scriptedDb([
      {
        rows: [
          {
            alert_id: 'ETHUSDT-open-2',
            type: 'open',
            symbol: 'ETHUSDT',
            tier: 'Elevated',
            episode_start: new Date('2022-11-08T12:00:00.000Z'),
            ts: new Date('2022-11-09T12:00:00.000Z'),
            vol_15m: 0.004,
            baseline_mean: null,
            baseline_std: null,
            z: null,
            reason: 'Elevated volatility',
            config_version: 'cfg-1',
            detector_version: '1.0.0',
            source: 'replay',
            episode_alert_id: null,
            episode_symbol: null,
            episode_tier: null,
            episode_max_tier: null,
            episode_started_at: null,
            episode_last_alert_at: null,
            episode_closed_at: null,
            episode_source: null,
          },
        ],
      },
    ]);

    const result = await getAlertContextTool.run({ alertId: 'ETHUSDT-open-2' }, toolContext(db));
    expect(result.episode).toBeNull();
    expect(db.calls[0]?.values).toEqual(['ETHUSDT-open-2', defaultAlert.ts]);
  });

  it('rejects an alert that is not stored', async () => {
    const db = scriptedDb([{ rows: [] }]);
    await expect(getAlertContextTool.run({}, toolContext(db))).rejects.toThrow(/not stored/);
  });
});

describe('get_detector_snapshot', () => {
  it('returns the row at the alert time with its age', async () => {
    const db = scriptedDb([
      {
        rows: [
          {
            symbol: 'BTCUSDT',
            ts: new Date('2022-11-09T11:59:00.000Z'),
            close: 16_000,
            vol_5m: 0.001,
            vol_15m: 0.004,
            vol_1h: 0.002,
            vol_24h: 0.0015,
            ewma: 0.0018,
            parkinson: 0.0017,
            volume_ratio: 3,
            baseline_mean: 0.001,
            baseline_std: 0.0005,
            z: 6,
            percentile: 99,
            tier: 'High',
            in_episode: true,
            warming_up: false,
            gap_minutes: 0,
            config_version: 'cfg-1',
            source: 'replay',
          },
        ],
      },
    ]);

    const result = await getDetectorSnapshotTool.run({}, toolContext(db));
    expect(result).toMatchObject({
      available: true,
      rowTs: '2022-11-09T11:59:00.000Z',
      ageMinutes: 1,
      tier: 'High',
      z: 6,
      inEpisode: true,
    });
  });

  it('reports unavailability instead of inventing a row', async () => {
    const result = await getDetectorSnapshotTool.run({}, toolContext(scriptedDb([{ rows: [] }])));
    expect(result).toMatchObject({ available: false, symbol: 'BTCUSDT' });
  });
});

describe('get_vol_stats', () => {
  it('computes quantiles and the missing-minute count', async () => {
    const db = scriptedDb([
      {
        rows: [0.001, 0.002, 0.003, 0.004].map((value) => ({
          ts: new Date('2022-11-09T11:00:00.000Z'),
          vol_15m: value,
          z: 5,
          percentile: 97,
        })),
      },
    ]);

    const result = await getVolStatsTool.run({}, toolContext(db));
    expect(result.samples).toBe(4);
    expect(result.missingMinutes).toBe(1436);
    expect(result.mean).toBeCloseTo(0.0025, 10);
    expect(result.std).toBeCloseTo(0.001291, 6);
    expect(result.p50).toBeCloseTo(0.0025, 10);
    expect(result.p90).toBeCloseTo(0.0037, 10);
    expect(result.p95).toBeCloseTo(0.00385, 10);
    expect(result.current).toMatchObject({ vol15m: 0.004, z: 5, percentile: 97 });
  });

  it('returns null statistics for an empty window', async () => {
    const result = await getVolStatsTool.run({}, toolContext(scriptedDb([{ rows: [] }])));
    expect(result).toMatchObject({
      samples: 0,
      mean: null,
      std: null,
      min: null,
      max: null,
      current: null,
    });
  });
});

describe('get_baseline_distribution', () => {
  it('keeps only the 15-minute detector grid', async () => {
    const aligned = Date.UTC(2022, 10, 8, 11, 0);
    const db = scriptedDb([
      {
        rows: [
          { ts: new Date(aligned), open_time: aligned, vol_15m: 0.002 },
          { ts: new Date(aligned + 60_000), open_time: aligned + 60_000, vol_15m: 0.9 },
        ],
      },
    ]);

    const result = await getBaselineDistributionTool.run({}, toolContext(db));
    expect(result.gridMinutes).toBe(15);
    expect(result.points).toHaveLength(1);
    expect(result.count).toBe(1);
    expect(result.mean).toBe(0.002);
    expect(result.std).toBeNull();
  });

  it('reports an empty sample when no row falls on the grid', async () => {
    const db = scriptedDb([{ rows: [] }]);

    const result = await getBaselineDistributionTool.run({}, toolContext(db));

    expect(result).toMatchObject({ points: [], count: 0, mean: null, std: null });
  });
});

describe('get_recent_alerts', () => {
  it('groups alerts into episodes and keeps peak z', async () => {
    const db = scriptedDb([
      {
        rows: [
          {
            alert_id: 'ep-1',
            type: 'open',
            tier: 'High',
            ts: new Date('2022-11-08T12:00:00.000Z'),
            z: 6,
            episode_start: new Date('2022-11-08T12:00:00.000Z'),
            max_tier: 'High',
            closed_at: new Date('2022-11-08T14:00:00.000Z'),
          },
          {
            alert_id: 'ep-1-escalate',
            type: 'escalate',
            tier: 'High',
            ts: new Date('2022-11-08T13:00:00.000Z'),
            z: 7,
            episode_start: new Date('2022-11-08T12:00:00.000Z'),
            max_tier: null,
            closed_at: null,
          },
          {
            alert_id: 'ep-1-close',
            type: 'close',
            tier: 'High',
            ts: new Date('2022-11-08T14:00:00.000Z'),
            z: 1,
            episode_start: new Date('2022-11-08T12:00:00.000Z'),
            max_tier: null,
            closed_at: null,
          },
          {
            alert_id: 'ep-2',
            type: 'open',
            tier: 'Elevated',
            ts: new Date('2022-11-01T00:00:00.000Z'),
            z: 4,
            episode_start: new Date('2022-11-01T00:00:00.000Z'),
            max_tier: 'Elevated',
            closed_at: null,
          },
        ],
      },
    ]);

    const result = await getRecentAlertsTool.run({}, toolContext(db));
    expect(result.alerts).toHaveLength(4);
    const first = result.episodes.find((episode) => episode.episodeId === 'ep-1');
    expect(first).toMatchObject({
      maxTier: 'High',
      durationMinutes: 120,
      alertCount: 3,
      maxZ: 7,
      closedAt: '2022-11-08T14:00:00.000Z',
    });
    const open = result.episodes.find((episode) => episode.episodeId === 'ep-2');
    expect(open?.closedAt).toBeNull();
    expect(open?.durationMinutes).toBe(12_240);
  });
});

describe('get_returns_multi_horizon', () => {
  it('computes returns from stored closes', async () => {
    const closes: Array<[number, number]> = [
      [Date.parse('2022-11-08T12:00:00.000Z'), 100],
      [Date.parse('2022-11-09T08:00:00.000Z'), 110],
      [Date.parse('2022-11-09T11:00:00.000Z'), 121],
      [Date.parse('2022-11-09T11:45:00.000Z'), 118],
      [Date.parse('2022-11-09T11:55:00.000Z'), 120],
      [Date.parse('2022-11-09T12:00:00.000Z'), 122],
    ];
    const db = scriptedDb([
      {
        rows: closes.map(([at, close]) => ({ ts: new Date(at), close })),
      },
    ]);

    const result = await getReturnsMultiHorizonTool.run({}, toolContext(db));
    const byMinutes = new Map(result.horizons.map((horizon) => [horizon.minutes, horizon]));
    expect(byMinutes.get(5)?.returnFraction).toBeCloseTo(0.0166666667, 8);
    expect(byMinutes.get(15)?.returnFraction).toBeCloseTo(0.0338983051, 8);
    expect(byMinutes.get(60)?.returnFraction).toBeCloseTo(0.0082644628, 8);
    expect(byMinutes.get(240)?.returnFraction).toBeCloseTo(0.1090909091, 8);
    expect(byMinutes.get(1440)?.returnFraction).toBeCloseTo(0.22, 8);
  });

  it('returns null when a close is outside tolerance', async () => {
    const db = scriptedDb([
      {
        rows: [
          { ts: new Date('2022-11-09T11:00:00.000Z'), close: 100 },
          { ts: new Date('2022-11-09T12:00:00.000Z'), close: 101 },
        ],
      },
    ]);
    const result = await getReturnsMultiHorizonTool.run({ horizons: [5] }, toolContext(db));
    expect(result.horizons[0]).toMatchObject({ minutes: 5, returnFraction: null, fromTs: null });
  });
});

describe('get_volume_surge', () => {
  it('compares the current minute with the trailing baseline', async () => {
    const db = scriptedDb([
      {
        rows: [
          { ts: new Date('2022-11-09T11:58:00.000Z'), quote_volume: 100 },
          { ts: new Date('2022-11-09T11:59:00.000Z'), quote_volume: 120 },
          { ts: new Date('2022-11-09T12:00:00.000Z'), quote_volume: 500 },
        ],
      },
    ]);

    const result = await getVolumeSurgeTool.run({}, toolContext(db));
    expect(result.current?.quoteVolume).toBe(500);
    expect(result.baselineMeanQuoteVolume).toBe(110);
    expect(result.ratio).toBeCloseTo(4.545455, 6);
    expect(result.percentile).toBe(100);
    expect(result.samples).toBe(3);
  });

  it('treats a stale last candle as no current minute', async () => {
    const db = scriptedDb([
      {
        rows: [
          { ts: new Date('2022-11-09T11:50:00.000Z'), quote_volume: 100 },
          { ts: new Date('2022-11-09T11:51:00.000Z'), quote_volume: 120 },
        ],
      },
    ]);
    const result = await getVolumeSurgeTool.run({}, toolContext(db));
    expect(result.current).toBeNull();
    expect(result.ratio).toBeNull();
    expect(result.percentile).toBeNull();
  });
});

describe('get_cross_asset_correlation', () => {
  it('correlates aligned 15-minute returns and counts elevated peers', async () => {
    const at = (hour: number, minute: number) =>
      new Date(Date.UTC(2022, 10, 9, hour, minute)).toISOString();
    const series = (closes: number[]) =>
      closes.map((close, index) => ({ ts: at(11, index * 15), close }));
    const db = scriptedDb([
      { rows: series([100, 101, 102, 101, 103]) },
      {
        rows: [
          { symbol: 'ETHUSDT', tier: 'Elevated' },
          { symbol: 'SOLUSDT', tier: 'High' },
        ],
      },
      { rows: series([200, 202, 204, 202, 206]) },
      { rows: series([50, 49, 48, 49, 47]) },
    ]);

    const result = await getCrossAssetCorrelationTool.run({}, toolContext(db));
    const eth = result.peers.find((peer) => peer.symbol === 'ETHUSDT');
    const sol = result.peers.find((peer) => peer.symbol === 'SOLUSDT');
    expect(eth?.correlation).toBeCloseTo(1, 6);
    expect(sol?.correlation).toBeCloseTo(-1, 3);
    expect(eth?.tier).toBe('Elevated');
    expect(result.peerCount).toBe(2);
    expect(result.elevatedPeers).toEqual(['ETHUSDT', 'SOLUSDT']);
  });
});

describe('find_similar_episodes', () => {
  it('ranks analogues and summarises forward returns', async () => {
    const db = scriptedDb([
      {
        rows: [
          {
            ts: new Date('2022-11-09T11:59:00.000Z'),
            vol_15m: 0.004,
            z: 6,
            volume_ratio: 3,
            peer_elevated: 1,
          },
        ],
      },
      {
        rows: [
          {
            episode_id: 'ep-1',
            symbol: 'BTCUSDT',
            started_at: new Date('2021-05-19T00:00:00.000Z'),
            closed_at: new Date('2021-05-19T06:00:00.000Z'),
            max_tier: 'High',
            vol_15m: 0.003,
            z: 5,
            volume_ratio: 2,
            peer_elevated: 1,
            close_start: 100,
            close_1h: 101,
            close_4h: 98,
            close_24h: 105,
            distance: '1.2',
          },
          {
            episode_id: 'ep-2',
            symbol: 'BTCUSDT',
            started_at: new Date('2022-05-10T00:00:00.000Z'),
            closed_at: new Date('2022-05-10T02:00:00.000Z'),
            max_tier: 'Elevated',
            vol_15m: 0.004,
            z: 6,
            volume_ratio: 3,
            peer_elevated: 1,
            close_start: 100,
            close_1h: null,
            close_4h: 100,
            close_24h: 100,
            distance: '2.5',
          },
        ],
      },
    ]);

    const result = await findSimilarEpisodesTool.run({}, toolContext(db));
    expect(result.features).toEqual({ vol15m: 0.004, z: 6, volumeRatio: 3 });
    expect(result.analogues[0]).toMatchObject({
      episodeId: 'ep-1',
      distance: 1.2,
      durationMinutes: 360,
      forwardReturns: { h1: 0.01, h4: -0.02, h24: 0.05 },
    });
    expect(result.analogues[1]?.forwardReturns.h1).toBeNull();
    const h1 = result.forwardSummary.find((summary) => summary.horizonHours === 1);
    expect(h1).toMatchObject({ samples: 1, mean: 0.01, median: 0.01, positiveShare: 1 });
    const h4 = result.forwardSummary.find((summary) => summary.horizonHours === 4);
    expect(h4).toMatchObject({ samples: 2, mean: -0.01, median: -0.01, positiveShare: 0 });
    expect(result.insufficientHistory).toBe(true);
  });

  it('reports insufficient history when the current row is missing', async () => {
    const db = scriptedDb([{ rows: [] }]);
    const result = await findSimilarEpisodesTool.run({}, toolContext(db));
    expect(result).toMatchObject({
      features: null,
      analogues: [],
      insufficientHistory: true,
    });
  });
});

describe('get_threshold_config', () => {
  it('returns the active config and recent proposals', async () => {
    const db = scriptedDb([
      {
        rows: [
          {
            version: 'cfg-1',
            params: { elevatedZ: 3 },
            created_at: new Date('2022-11-01T00:00:00.000Z'),
          },
        ],
      },
      {
        rows: [
          {
            id: 'p1',
            created_at: new Date('2022-11-02T00:00:00.000Z'),
            base_config_version: 'cfg-1',
            proposed: { highZ: 4.5 },
            status: 'pending',
          },
        ],
      },
    ]);

    const result = await getThresholdConfigTool.run({}, toolContext(db));
    expect(result.active).toEqual({
      version: 'cfg-1',
      params: { elevatedZ: 3 },
      createdAt: '2022-11-01T00:00:00.000Z',
    });
    expect(result.proposals[0]).toMatchObject({ id: 'p1', status: 'pending' });
  });

  it('returns null when no detector config exists', async () => {
    const db = scriptedDb([{ rows: [] }, { rows: [] }]);
    const result = await getThresholdConfigTool.run({}, toolContext(db));
    expect(result.active).toBeNull();
    expect(result.proposals).toEqual([]);
  });
});

describe('risk_score', () => {
  it('is deterministic, bounded and banded', async () => {
    const ctx = toolContext(scriptedDb([]));
    const result = await riskScoreTool.run(
      { z: 6, volumeRatio: 4, peerCount: 1, analogueSeverity: 0.5 },
      ctx,
    );

    expect(result.score).toBe(
      Math.min(100, Math.round(0.45 * 100 + 0.2 * 100 + 0.15 * 50 + 0.2 * 50)),
    );
    expect(result.level).toBe('High');
    expect(result.components.z).toBe(1);
    expect(result.components.volume).toBe(1);
  });

  it('clamps extreme inputs and defaults analogue severity', async () => {
    const result = await riskScoreTool.run(
      { z: 100, volumeRatio: 1, peerCount: 99 },
      toolContext(scriptedDb([])),
    );
    expect(result.score).toBeLessThanOrEqual(100);
    expect(result.components.peers).toBe(1);
    expect(result.components.analogue).toBe(0);
  });

  it('returns Low for quiet inputs', async () => {
    const result = await riskScoreTool.run(
      { z: 0, volumeRatio: 1, peerCount: 0, analogueSeverity: 0 },
      toolContext(scriptedDb([])),
    );
    expect(result.score).toBe(0);
    expect(result.level).toBe('Low');
  });
});

describe('recall_past_investigations', () => {
  function recallRow(overrides: Record<string, unknown> = {}) {
    return {
      investigation_id: 'inv-1',
      alert_id: 'BTCUSDT-1600000000000',
      symbol: 'BTCUSDT',
      created_at: new Date('2022-11-08T00:00:00.000Z'),
      inserted_at: new Date('2022-11-08T00:10:00.000Z'),
      risk_level: 'High',
      risk_score: 82,
      headline: 'Elevated volatility resolved',
      report: {
        schemaVersion: '1.0',
        investigationId: 'inv-1',
        alertId: 'BTCUSDT-1600000000000',
        symbol: 'BTCUSDT',
        trigger: 'alert',
        createdAt: '2022-11-08T00:00:00.000Z',
        headline: 'Elevated volatility resolved',
        risk: {
          level: 'High',
          score: 82,
          deterministic: 82,
          adjustment: 0,
          justification: 'Deterministic score.',
        },
        executiveSummary: 'The episode closed after thirty minutes.',
        findings: [],
        analogues: [],
        sources: [],
        recommendedActions: ['Continue monitoring BTCUSDT volatility.'],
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
        durationMs: 1,
      },
      regime: 'High',
      episode_tier: 'Elevated',
      episode_max_tier: 'High',
      episode_started_at: new Date('2022-11-08T00:00:00.000Z'),
      episode_closed_at: new Date('2022-11-08T00:30:00.000Z'),
      ...overrides,
    };
  }

  it('returns regime, executive summary and the later episode outcome', async () => {
    const db = scriptedDb([
      {
        rows: [
          recallRow({
            regime: 'Elevated',
            episode_tier: 'Elevated',
            episode_max_tier: 'High',
          }),
        ],
      },
    ]);

    const result = await recallPastInvestigationsTool.run(
      { regime: 'Elevated', windowHours: 48 },
      toolContext(db),
    );

    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]).toMatchObject({
      investigationId: 'inv-1',
      regime: 'Elevated',
      executiveSummary: 'The episode closed after thirty minutes.',
      outcome: {
        maxTier: 'High',
        durationMinutes: 30,
        escalated: true,
        subsided: false,
      },
    });
    expect(db.calls[0]?.values).toEqual([
      'BTCUSDT',
      defaultAlert.ts,
      '2022-11-07T12:00:00.000Z',
      'Elevated',
      5,
    ]);
  });

  it('drops rows outside the window, a mismatched regime, or still open at the alert', async () => {
    const db = scriptedDb([
      {
        rows: [
          recallRow({ investigation_id: 'keep' }),
          recallRow({
            investigation_id: 'wrong-regime',
            regime: 'Elevated',
            episode_tier: 'Elevated',
            episode_max_tier: 'Elevated',
          }),
          recallRow({
            investigation_id: 'too-old',
            created_at: new Date('2022-01-01T00:00:00.000Z'),
          }),
          recallRow({
            investigation_id: 'closed-after-alert',
            episode_closed_at: new Date('2022-11-09T13:00:00.000Z'),
          }),
        ],
      },
    ]);

    const result = await recallPastInvestigationsTool.run(
      { regime: 'High', windowHours: 48 },
      toolContext(db),
    );
    expect(result.matches.map((match) => match.investigationId)).toEqual(['keep']);
  });
});

describe('executeTool', () => {
  it('validates input before running', async () => {
    const execution = await executeTool(
      getVolStatsTool,
      { windowMinutes: 0 },
      toolContext(scriptedDb([])),
    );
    expect(execution.ok).toBe(false);
    expect(execution.error).toMatch(/rejected its input/);
    expect(execution.outputHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('returns a stable output hash and latency', async () => {
    const db = scriptedDb([{ rows: [] }]);
    let now = 1000;
    const execution = await executeTool(getVolStatsTool, {}, toolContext(db), {
      clock: () => {
        now += 25;
        return now;
      },
      newCallId: () => 'call-1',
    });
    expect(execution.ok).toBe(true);
    expect(execution.toolCallId).toBe('call-1');
    expect(execution.latencyMs).toBeGreaterThan(0);
    expect(execution.outputHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('times out a hanging tool', async () => {
    const hanging = {
      query: () => new Promise<{ rows: never[] }>(() => {}),
    };
    const execution = await executeTool(getVolStatsTool, {}, toolContext(hanging), {
      timeoutMs: 5,
    });
    expect(execution.ok).toBe(false);
    expect(execution.error).toMatch(/timed out after 5ms/);
    expect(execution.outputHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('reports a rejected tool', async () => {
    const execution = await executeTool(
      getAlertContextTool,
      {},
      toolContext(scriptedDb([{ rows: [] }])),
    );
    expect(execution.ok).toBe(false);
    expect(execution.error).toMatch(/not stored/);
  });
});
