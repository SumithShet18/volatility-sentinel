import { describe, expect, it } from 'vitest';
import { buildPlan, selectRoute, shortCircuitRoute } from '../../src/graph/routing.js';
import type { AlertSignal } from '../../src/graph/types.js';

const routing = { marketElevatedVolumeRatio: 2, systemicPeerCount: 2 };

const alert: AlertSignal = {
  alertId: 'BTCUSDT-open-1',
  alertType: 'open',
  symbol: 'BTCUSDT',
  tier: 'High',
  ts: '2022-11-09T12:00:00.000Z',
  episodeStart: '2022-11-09T11:45:00.000Z',
  z: 6,
};

describe('deterministic routing policy', () => {
  it('selects the market analyst and news for a single-asset High move', () => {
    const decision = selectRoute(
      'High',
      { volumeRatio: 1, elevatedPeers: 0, newsConfigured: true },
      routing,
    );
    expect(decision.specialists).toEqual([
      'anomaly_investigator',
      'market_analyst',
      'historical_analogue',
      'news_intelligence',
      'risk_assessor',
      'reporter',
    ]);
    expect(decision.route.shortCircuited).toBe(false);
  });

  it('drops news for a systemic move', () => {
    const decision = selectRoute(
      'High',
      { volumeRatio: 1, elevatedPeers: 2, newsConfigured: true },
      routing,
    );
    expect(decision.specialists).not.toContain('news_intelligence');
    expect(decision.rationale).toMatch(/systemic/);
  });

  it('drops news when the provider is not configured', () => {
    const decision = selectRoute(
      'High',
      { volumeRatio: 1, elevatedPeers: 0, newsConfigured: false },
      routing,
    );
    expect(decision.specialists).not.toContain('news_intelligence');
  });

  it('keeps the market analyst out of a quiet Elevated move', () => {
    const decision = selectRoute(
      'Elevated',
      { volumeRatio: 1, elevatedPeers: 0, newsConfigured: true },
      routing,
    );
    expect(decision.specialists).not.toContain('market_analyst');
  });

  it('reduces to the mandatory agents on a short circuit', () => {
    const decision = selectRoute(
      'High',
      { volumeRatio: 1, elevatedPeers: 0, newsConfigured: true },
      routing,
    );
    const route = shortCircuitRoute(decision.route);
    expect(route.shortCircuited).toBe(true);
    expect(route.selected).toEqual(['anomaly_investigator', 'risk_assessor', 'reporter']);
  });

  it('validates the plan and one goal per selected specialist', () => {
    const decision = selectRoute(
      'High',
      { volumeRatio: 1, elevatedPeers: 0, newsConfigured: true },
      routing,
    );
    const plan = buildPlan({
      alert,
      route: decision.route,
      specialists: decision.specialists,
      rationale: decision.rationale,
      policyVersion: 'routing-test',
      now: new Date('2026-12-08T00:00:00.000Z'),
      planId: 'plan-1',
    });
    expect(plan.specialists).toHaveLength(decision.specialists.length);
    expect(plan.goals).toHaveLength(decision.specialists.length);
    expect(plan.revision).toBe(0);
  });
});
