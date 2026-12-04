import { describe, expect, it } from 'vitest';
import type { DetectedAlert, DetectedRow } from '@volsentry/detector';
import { alertEventSchema, volatilityRowSchema } from '@volsentry/schemas';
import { buildAlertEvents, buildVolatilityRow, measureLatency } from '../src/events.js';

const row: DetectedRow = {
  symbol: 'BTCUSDT',
  ts: '2022-05-09T00:15:59.999Z',
  openTime: 1_652_050_500_000,
  close: 30_000,
  vol5m: 0.001,
  vol15m: 0.002,
  vol1h: 0.001,
  vol24h: null,
  ewma: 0.001,
  parkinson: 0.001,
  volumeRatio: 1.2,
  baselineMean: 0.001,
  baselineStd: 0.0001,
  z: 10,
  percentile: 99,
  tier: 'High',
  inEpisode: true,
  warmingUp: false,
  gapMinutes: 0,
};

const alert: DetectedAlert = {
  alertId: 'BTCUSDT-1652050500000',
  symbol: 'BTCUSDT',
  type: 'open',
  tier: 'High',
  episodeStart: '2022-05-09T00:15:59.999Z',
  ts: '2022-05-09T00:15:59.999Z',
  vol15m: 0.002,
  baselineMean: 0.001,
  baselineStd: 0.0001,
  z: 10,
  reason: 'High volatility',
};

describe('event enrichment', () => {
  it('produces a schema-valid volatility row with provenance', () => {
    const enriched = buildVolatilityRow(row, {
      configVersion: 'abc123',
      source: 'live',
      latencyMs: 42,
    });

    expect(volatilityRowSchema.safeParse(enriched).success).toBe(true);
    expect(enriched.latencyMs).toBe(42);
    expect(enriched.configVersion).toBe('abc123');
    expect(enriched.source).toBe('live');
  });

  it('produces schema-valid alert events with detector provenance', () => {
    const enriched = buildAlertEvents([alert], {
      configVersion: 'abc123',
      source: 'replay',
    });

    expect(enriched).toHaveLength(1);
    expect(alertEventSchema.safeParse(enriched[0]).success).toBe(true);
    expect(enriched[0]?.detectorVersion).toBeTruthy();
    expect(enriched[0]?.source).toBe('replay');
  });

  it('measures latency and clamps clock skew', () => {
    expect(measureLatency(1000, 800)).toBe(200);
    expect(measureLatency(1000, 1200)).toBe(0);
  });
});
