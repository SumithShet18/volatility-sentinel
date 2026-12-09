import { describe, expect, it } from 'vitest';
import type { AlertSignal, Queryable } from '@volsentry/agents-core';
import { readRoutingSignals } from '../src/signals.js';
import { createAgentsMetrics } from '../src/metrics.js';

const alert: AlertSignal = {
  alertId: 'BTCUSDT-1',
  alertType: 'open',
  symbol: 'BTCUSDT',
  tier: 'High',
  ts: '2026-12-09T00:00:00.000Z',
  episodeStart: '2026-12-09T00:00:00.000Z',
  z: 4,
};

function db(row: Record<string, unknown> | undefined): Queryable {
  return {
    async query<T>() {
      return { rows: row === undefined ? [] : [row as T] };
    },
  };
}

describe('routing signals', () => {
  it('reads the latest volume ratio and elevated peer count', async () => {
    const signals = await readRoutingSignals(
      db({ volume_ratio: '2.5', elevated_peers: '1' }),
      alert,
      true,
    );
    expect(signals).toEqual({ volumeRatio: 2.5, elevatedPeers: 1, newsConfigured: true });
  });

  it('falls back to neutral values when no row exists', async () => {
    const signals = await readRoutingSignals(db(undefined), alert, false);
    expect(signals).toEqual({ volumeRatio: 1, elevatedPeers: 0, newsConfigured: false });
  });

  it('clamps invalid numbers instead of inventing a signal', async () => {
    const signals = await readRoutingSignals(
      db({ volume_ratio: '0', elevated_peers: '-3' }),
      alert,
      false,
    );
    expect(signals.volumeRatio).toBe(1);
    expect(signals.elevatedPeers).toBe(0);
  });
});

describe('agents metrics', () => {
  it('registers investigation, cost and news counters', async () => {
    const metrics = createAgentsMetrics();
    metrics.investigations.inc({ status: 'completed', trigger: 'alert' });
    metrics.newsCredits.inc(2);
    metrics.newsCacheHits.inc();

    const text = await metrics.registry.metrics();
    expect(text).toContain('agents_investigations_total{status="completed",trigger="alert"} 1');
    expect(text).toContain('agents_news_credits_total 2');
    expect(text).toContain('agents_news_cache_hits_total 1');
  });
});
