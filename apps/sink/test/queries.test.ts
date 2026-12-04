import { describe, expect, it } from 'vitest';
import type { AlertEvent, VolatilityRow } from '@volsentry/schemas';
import {
  alertParams,
  episodeParams,
  episodeShape,
  volatilityBulkInsert,
  volatilityParams,
  VOLATILITY_UPSERT,
} from '../src/queries.js';

const row: VolatilityRow = {
  symbol: 'ETHUSDT',
  ts: '2022-05-09T00:15:59.999Z',
  openTime: 1_652_050_500_000,
  close: 2000,
  vol5m: 0.001,
  vol15m: 0.002,
  vol1h: 0.001,
  vol24h: null,
  ewma: 0.001,
  parkinson: 0.001,
  volumeRatio: 1.1,
  baselineMean: 0.001,
  baselineStd: 0.0001,
  z: 10,
  percentile: 99,
  tier: 'High',
  inEpisode: true,
  warmingUp: false,
  gapMinutes: 0,
  latencyMs: 15,
  configVersion: 'abc123',
  source: 'live',
};

const baseAlert: AlertEvent = {
  alertId: 'ETHUSDT-1652050500000',
  symbol: 'ETHUSDT',
  type: 'open',
  tier: 'High',
  episodeStart: '2022-05-09T00:15:59.999Z',
  ts: '2022-05-09T00:15:59.999Z',
  vol15m: 0.002,
  baselineMean: 0.001,
  baselineStd: 0.0001,
  z: 10,
  reason: 'High volatility',
  configVersion: 'abc123',
  detectorVersion: '1.0.0',
  source: 'live',
};

describe('sink parameter mapping', () => {
  it('maps volatility rows in column order', () => {
    const params = volatilityParams(row);
    expect(params).toHaveLength(22);
    expect(params[0]).toBe('ETHUSDT');
    expect(params[1]).toBe(row.ts);
    expect(params[15]).toBe('High');
    expect(params[20]).toBe('abc123');
    expect(VOLATILITY_UPSERT).toContain('ON CONFLICT (symbol, ts) DO UPDATE');
  });

  it('maps alert rows in column order', () => {
    const params = alertParams(baseAlert);
    expect(params).toHaveLength(14);
    expect(params[0]).toBe(baseAlert.alertId);
    expect(params[12]).toBe('1.0.0');
  });

  it('builds a multi-row upsert and de-duplicates keys', () => {
    const second = { ...row, symbol: 'BTCUSDT' as const };
    const duplicate = { ...row, close: 2001 };
    const bulk = volatilityBulkInsert([row, second, duplicate]);

    expect(bulk.text).toContain('VALUES ($1, $2');
    expect(bulk.text).toContain('$43, $44');
    expect(bulk.values).toHaveLength(44);
    expect(bulk.values[3]).toBe(2001);
  });
});

describe('episode lifecycle', () => {
  it('opens an episode at its initial tier', () => {
    expect(episodeShape(baseAlert)).toEqual({
      tier: 'High',
      maxTier: 'High',
      closedAt: null,
    });
  });

  it('keeps the episode open when escalating', () => {
    const escalate: AlertEvent = { ...baseAlert, type: 'escalate', tier: 'High' };
    expect(episodeShape(escalate)).toEqual({
      tier: 'Elevated',
      maxTier: 'High',
      closedAt: null,
    });
    expect(episodeParams(escalate)[6]).toBeNull();
  });

  it('records the close timestamp', () => {
    const close: AlertEvent = { ...baseAlert, type: 'close', tier: 'Elevated' };
    expect(episodeShape(close)).toEqual({
      tier: 'Elevated',
      maxTier: 'Elevated',
      closedAt: close.ts,
    });
  });
});
