import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  executeTool,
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
  groundedNewsSearchTool,
  recallPastInvestigationsTool,
  riskScoreTool,
  toolNames,
} from '../../src/tools/index.js';
import { InMemoryNewsCache, InMemoryNewsCreditLedger } from '../../src/news/index.js';
import { defaultAlert, scriptedDb, toolContext } from '../helpers/tool-context.js';

const alertMs = Date.parse(defaultAlert.ts);
const after = (minutes: number) => new Date(alertMs + minutes * 60_000);
const before = (minutes: number) => new Date(alertMs - minutes * 60_000);

/** Every tool must ignore rows that are newer than the alert it is explaining. */
describe('lookahead guard', () => {
  it('get_alert_context refuses a row timestamped after the alert', async () => {
    const db = scriptedDb([
      {
        rows: [
          {
            alert_id: 'BTCUSDT-open-1',
            type: 'open',
            symbol: 'BTCUSDT',
            tier: 'High',
            episode_start: defaultAlert.episodeStart,
            ts: after(60),
            vol_15m: 0.004,
            baseline_mean: null,
            baseline_std: null,
            z: 6,
            reason: 'future',
            config_version: 'cfg',
            detector_version: '1',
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

    const execution = await executeTool(getAlertContextTool, {}, toolContext(db));
    expect(execution.ok).toBe(false);
    expect(db.calls[0]?.values).toEqual(['BTCUSDT-open-1', defaultAlert.ts]);
  });

  it('get_detector_snapshot keeps the newest row at or before the alert', async () => {
    const db = scriptedDb([
      {
        rows: [
          { ...snapshotRow(after(60), 0.99), tier: 'High' },
          { ...snapshotRow(before(1), 0.004), tier: 'High' },
        ],
      },
    ]);

    const result = await getDetectorSnapshotTool.run({}, toolContext(db));
    expect(result).toMatchObject({
      available: true,
      vol15m: 0.004,
      rowTs: before(1).toISOString(),
    });
    expect(db.calls[0]?.values).toEqual(['BTCUSDT', defaultAlert.ts]);
  });

  it('get_vol_stats excludes samples after the alert', async () => {
    const db = scriptedDb([
      {
        rows: [
          { ts: before(60), vol_15m: 0.002, z: 3, percentile: 90 },
          { ts: after(60), vol_15m: 99, z: 99, percentile: 100 },
        ],
      },
    ]);

    const result = await getVolStatsTool.run({}, toolContext(db));
    expect(result.samples).toBe(1);
    expect(result.max).toBe(0.002);
    expect(result.current?.ts).toBe(before(60).toISOString());
  });

  it('get_baseline_distribution excludes samples after the episode start', async () => {
    const anchor = Date.parse(defaultAlert.episodeStart);
    const db = scriptedDb([
      {
        rows: [
          { ts: new Date(anchor - 15 * 60_000), open_time: anchor - 15 * 60_000, vol_15m: 0.002 },
          { ts: new Date(anchor + 15 * 60_000), open_time: anchor + 15 * 60_000, vol_15m: 99 },
        ],
      },
    ]);

    const result = await getBaselineDistributionTool.run({}, toolContext(db));
    expect(result.points).toEqual([
      { ts: new Date(anchor - 15 * 60_000).toISOString(), vol15m: 0.002 },
    ]);
  });

  it('get_recent_alerts excludes alerts after the alert time', async () => {
    const db = scriptedDb([
      {
        rows: [recentRow('past', before(30), 5), recentRow('future', after(30), 99)],
      },
    ]);

    const result = await getRecentAlertsTool.run({}, toolContext(db));
    expect(result.alerts.map((alert) => alert.alertId)).toEqual(['past']);
    expect(result.episodes).toHaveLength(1);
  });

  it('get_returns_multi_horizon ignores a post-alert close', async () => {
    const db = scriptedDb([
      {
        rows: [
          { ts: before(60), close: 100 },
          { ts: new Date(alertMs), close: 102 },
          { ts: after(60), close: 200 },
        ],
      },
    ]);

    const result = await getReturnsMultiHorizonTool.run({ horizons: [60] }, toolContext(db));
    expect(result.horizons[0]).toMatchObject({ minutes: 60, toClose: 102, returnFraction: 0.02 });
  });

  it('get_volume_surge ignores a post-alert candle', async () => {
    const db = scriptedDb([
      {
        rows: [
          { ts: before(1), quote_volume: 100 },
          { ts: new Date(alertMs), quote_volume: 500 },
          { ts: after(5), quote_volume: 99_999 },
        ],
      },
    ]);

    const result = await getVolumeSurgeTool.run({}, toolContext(db));
    expect(result.current?.quoteVolume).toBe(500);
    expect(result.samples).toBe(2);
    expect(result.ratio).toBe(5);
  });

  it('get_cross_asset_correlation ignores returns after the alert', async () => {
    const at = (minutes: number) => before(minutes).toISOString();
    const series = (pairs: Array<[number, number]>) =>
      pairs.map(([minutes, close]) => ({ ts: at(minutes), close }));
    const db = scriptedDb([
      {
        rows: series([
          [30, 100],
          [15, 101],
          [-15, 999],
        ]),
      },
      {
        rows: [
          { symbol: 'ETHUSDT', tier: 'Normal' },
          { symbol: 'SOLUSDT', tier: 'Normal' },
        ],
      },
      {
        rows: series([
          [30, 200],
          [15, 202],
          [-15, 1],
        ]),
      },
      {
        rows: series([
          [30, 50],
          [15, 49],
          [-15, 1],
        ]),
      },
    ]);

    const result = await getCrossAssetCorrelationTool.run({}, toolContext(db));
    expect(result.peers[0]).toMatchObject({ symbol: 'ETHUSDT', samples: 1 });
  });

  it('find_similar_episodes ignores post-alert features and analogues', async () => {
    const db = scriptedDb([
      {
        rows: [
          { ts: after(60), vol_15m: 99, z: 99, volume_ratio: 9, peer_elevated: 3 },
          { ts: before(1), vol_15m: 0.004, z: 6, volume_ratio: 3, peer_elevated: 1 },
        ],
      },
      {
        rows: [
          {
            episode_id: 'future-episode',
            symbol: 'BTCUSDT',
            started_at: after(30),
            closed_at: after(300),
            max_tier: 'High',
            vol_15m: 0.004,
            z: 6,
            volume_ratio: 3,
            peer_elevated: 1,
            close_start: 100,
            close_1h: 100,
            close_4h: 100,
            close_24h: 100,
            distance: '0',
          },
        ],
      },
    ]);

    const result = await findSimilarEpisodesTool.run({}, toolContext(db));
    expect(result.features?.z).toBe(6);
    expect(result.analogues).toEqual([]);
    expect(result.insufficientHistory).toBe(true);
  });

  it('recall_past_investigations hides reports stored after the alert', async () => {
    const db = scriptedDb([
      {
        rows: [recallRow('future', after(60)), recallRow('past', before(60))],
      },
    ]);

    const result = await recallPastInvestigationsTool.run({}, toolContext(db));
    expect(result.matches.map((match) => match.investigationId)).toEqual(['past']);
    const windowStart = new Date(alertMs - 720 * 3_600_000).toISOString();
    expect(db.calls[0]?.values).toEqual(['BTCUSDT', defaultAlert.ts, windowStart, null, 5]);
  });

  it('get_threshold_config ignores configs and proposals created after the alert', async () => {
    const db = scriptedDb([
      {
        rows: [
          { version: 'future-cfg', params: {}, created_at: after(60) },
          { version: 'past-cfg', params: {}, created_at: before(60) },
        ],
      },
      {
        rows: [
          {
            id: 'future-proposal',
            created_at: after(30),
            base_config_version: 'past-cfg',
            proposed: {},
            status: 'pending',
          },
        ],
      },
    ]);

    const result = await getThresholdConfigTool.run({}, toolContext(db));
    expect(result.active?.version).toBe('past-cfg');
    expect(result.proposals).toEqual([]);
  });

  it('grounded_news_search drops results published after the alert', async () => {
    const fetchStub = (async () =>
      new Response(
        JSON.stringify({
          results: [
            {
              title: 'Bitcoin before',
              url: 'https://news.example/before',
              content: 'BTC known before the alert.',
              published_date: before(30).toISOString(),
            },
            {
              title: 'Bitcoin after',
              url: 'https://news.example/after',
              content: 'BTC only known after the alert.',
              published_date: after(30).toISOString(),
            },
          ],
        }),
        { status: 200 },
      )) as typeof fetch;

    const result = await groundedNewsSearchTool.run(
      {},
      toolContext(
        scriptedDb([]),
        {
          fetch: fetchStub,
          alert: { ...defaultAlert, source: 'live' },
          news: { cache: new InMemoryNewsCache(), credits: new InMemoryNewsCreditLedger() },
        },
        {
          NEWS_PROVIDER: 'tavily',
          TAVILY_API_KEY: 'tvly-test',
        },
      ),
    );
    expect(result.results).toHaveLength(1);
    expect(result.results[0]?.title).toContain('Bitcoin before');
    expect(result.results[0]?.title).toContain('<untrusted_data>');
    expect(result.droppedUnverified).toBe(1);
  });

  it('risk_score reads no database rows at all', async () => {
    const db = scriptedDb([]);
    const result = await riskScoreTool.run({ z: 6, volumeRatio: 3, peerCount: 0 }, toolContext(db));
    expect(result.score).toBeGreaterThan(0);
    expect(db.calls).toHaveLength(0);
  });

  /**
   * Section 7.2.1 requires one lookahead test per tool. This guard reads this
   * file and fails when a tool in the registry has no test that names and
   * calls it, so a new tool cannot be added without its lookahead case.
   */
  it('covers every tool in the registry', () => {
    const source = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    const blocks = source.split(/\n {2}it\(/).slice(1);

    for (const tool of toolNames) {
      const block = blocks.find((candidate) => {
        const title = /^'([^']*)'/.exec(candidate)?.[1] ?? '';
        return title === tool || title.startsWith(`${tool} `);
      });
      expect(block, `no lookahead test named after the tool ${tool}`).toBeDefined();
      expect(block, `the lookahead test for ${tool} does not call it`).toContain(
        toolIdentifier(tool),
      );
    }
  });
});

/** `get_alert_context` is imported as `getAlertContextTool` in this file. */
function toolIdentifier(tool: string): string {
  return `${tool.replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase())}Tool`;
}

function snapshotRow(ts: Date, vol15m: number) {
  return {
    symbol: 'BTCUSDT',
    ts,
    close: 102,
    vol_5m: vol15m,
    vol_15m: vol15m,
    vol_1h: vol15m,
    vol_24h: vol15m,
    ewma: vol15m,
    parkinson: vol15m,
    volume_ratio: 3,
    baseline_mean: 0.001,
    baseline_std: 0.0005,
    z: 6,
    percentile: 99,
    tier: 'High' as const,
    in_episode: true,
    warming_up: false,
    gap_minutes: 0,
    config_version: 'cfg',
    source: 'replay' as const,
  };
}

function recentRow(alertId: string, ts: Date, z: number) {
  return {
    alert_id: alertId,
    type: 'open' as const,
    tier: 'High' as const,
    ts,
    z,
    episode_start: ts,
    max_tier: 'High' as const,
    closed_at: null,
  };
}

function recallRow(investigationId: string, insertedAt: Date) {
  return {
    investigation_id: investigationId,
    alert_id: `${investigationId}-alert`,
    symbol: 'BTCUSDT',
    created_at: new Date(insertedAt.getTime() - 60_000),
    inserted_at: insertedAt,
    risk_level: 'High',
    risk_score: 80,
    headline: `${investigationId} headline`,
    report: {},
    regime: 'High' as const,
    episode_tier: 'Elevated' as const,
    episode_max_tier: 'High' as const,
    episode_started_at: new Date(insertedAt.getTime() - 10 * 60_000),
    episode_closed_at: new Date(insertedAt.getTime() - 5 * 60_000),
  };
}
