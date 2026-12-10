import { describe, expect, it } from 'vitest';
import type { DetectorSettings } from '@volsentry/detector';
import type { Kline, Symbol } from '@volsentry/schemas';
import {
  ArchiveIndexBuilder,
  applyAlertToEpisode,
  rowsPerStatement,
  shouldStoreVolatilityRow,
} from '../src/analogue-index.js';

const MINUTE_MS = 60_000;
const BASE_TIME = Date.parse('2022-05-09T00:00:00.000Z');

function testSettings(overrides: Partial<DetectorSettings> = {}): DetectorSettings {
  return {
    baselineWindowMinutes: 60,
    baselineGridMinutes: 15,
    baselinePoints: 4,
    minBaselinePoints: 2,
    minValidFraction: 0.8,
    minStdRatio: 0.1,
    ewmaLambda: 0.94,
    elevatedZ: 3,
    highZ: 5,
    exitZ: 0.5,
    exitConfirmMinutes: 2,
    cooldownMinutes: 30,
    floors: { default: 0 },
    ...overrides,
  };
}

function buildKlines(closes: readonly number[], symbol: Symbol = 'BTCUSDT'): Kline[] {
  return closes.map((close, index) => {
    const openTime = BASE_TIME + index * MINUTE_MS;
    const open = index === 0 ? close : closes[index - 1]!;
    return {
      symbol,
      openTime,
      closeTime: openTime + MINUTE_MS - 1,
      open,
      high: Math.max(open, close) * 1.0002,
      low: Math.min(open, close) * 0.9998,
      close,
      volume: 1,
      quoteVolume: 1000 + index,
      trades: 10,
      isClosed: true,
      ingestTime: openTime + MINUTE_MS + 250,
    };
  });
}

function calmCloses(count: number, amplitude = 0.0006, start = 30_000): number[] {
  const closes: number[] = [start];
  for (let index = 1; index < count; index += 1) {
    const sign = index % 2 === 0 ? 1 : -1;
    closes.push(closes[index - 1]! * (1 + sign * amplitude));
  }
  return closes;
}

function injectDrop(closes: number[], at: number, drop: number): number[] {
  const result = closes.slice();
  const previous = result[at - 1]!;
  result[at] = previous * (1 - drop);
  for (let index = at + 1; index < result.length; index += 1) {
    result[index] = result[at]! * (1 + 0.0002 * (index - at));
  }
  return result;
}

describe('archive index row selection', () => {
  it('keeps the grid rows and every row inside an episode window', () => {
    const gridOpenTime = 3 * 15 * MINUTE_MS - MINUTE_MS;

    expect(shouldStoreVolatilityRow({ openTime: gridOpenTime, inEpisode: false }, 15)).toBe(true);
    expect(
      shouldStoreVolatilityRow({ openTime: gridOpenTime + MINUTE_MS, inEpisode: false }, 15),
    ).toBe(false);
    expect(
      shouldStoreVolatilityRow({ openTime: gridOpenTime + MINUTE_MS, inEpisode: true }, 15),
    ).toBe(true);
  });
});

describe('archive index episodes', () => {
  it('opens, escalates and closes one episode per alert id', () => {
    const builder = new ArchiveIndexBuilder({
      symbol: 'BTCUSDT',
      settings: testSettings({ elevatedZ: 1.5, highZ: 6, exitConfirmMinutes: 2 }),
      gridMinutes: 15,
      configVersion: 'cfg-test',
    });
    const closes = injectDrop(calmCloses(220), 90, 0.03);

    for (const kline of buildKlines(closes)) builder.process(kline);

    const episodes = builder.episodes();
    expect(episodes).toHaveLength(1);
    expect(episodes[0]).toMatchObject({
      alertId: `BTCUSDT-${Date.parse(episodes[0]!.startedAt)}`,
      symbol: 'BTCUSDT',
      source: 'archive',
    });
    expect(episodes[0]?.closedAt).not.toBeNull();
    expect(Date.parse(episodes[0]!.closedAt!)).toBeGreaterThan(Date.parse(episodes[0]!.startedAt));
  });

  it('keeps the highest tier reached inside an episode', () => {
    const builder = new ArchiveIndexBuilder({
      symbol: 'BTCUSDT',
      settings: testSettings({ elevatedZ: 1.5, highZ: 6, exitConfirmMinutes: 2 }),
      gridMinutes: 15,
      configVersion: 'cfg-test',
    });
    const closes = injectDrop(calmCloses(220), 90, 0.0025);
    closes[96] = closes[95]! * 0.97;
    for (let index = 97; index < 160; index += 1) {
      closes[index] = closes[96]! * (1 + 0.0001 * (index - 96));
    }

    for (const kline of buildKlines(closes)) builder.process(kline);

    expect(builder.episodes()[0]?.maxTier).toBe('High');
    expect(builder.alerts().some((alert) => alert.type === 'escalate')).toBe(true);
  });

  it('stamps every stored row and episode with the archive source', () => {
    const builder = new ArchiveIndexBuilder({
      symbol: 'BTCUSDT',
      settings: testSettings(),
      gridMinutes: 15,
      configVersion: 'cfg-test',
    });

    for (const kline of buildKlines(calmCloses(120))) builder.process(kline);

    expect(builder.volatilityRows().length).toBeGreaterThan(0);
    expect(builder.volatilityRows().every((row) => row.source === 'archive')).toBe(true);
    expect(builder.volatilityRows().every((row) => row.configVersion === 'cfg-test')).toBe(true);
  });
});

describe('applyAlertToEpisode', () => {
  it('creates the episode from the opening alert', () => {
    const episode = applyAlertToEpisode(null, {
      alertId: 'BTCUSDT-1',
      symbol: 'BTCUSDT',
      type: 'open',
      tier: 'Elevated',
      episodeStart: '2022-05-09T00:00:00.000Z',
      ts: '2022-05-09T00:01:00.000Z',
      vol15m: 0.01,
      baselineMean: 0.001,
      baselineStd: 0.0002,
      z: 4,
      reason: 'elevated',
    });

    expect(episode).toMatchObject({
      alertId: 'BTCUSDT-1',
      tier: 'Elevated',
      maxTier: 'Elevated',
      startedAt: '2022-05-09T00:00:00.000Z',
      lastAlertAt: '2022-05-09T00:01:00.000Z',
      closedAt: null,
      source: 'archive',
    });
  });
});

describe('rowsPerStatement', () => {
  it('keeps a 22-column volatility batch under the bind-parameter limit', () => {
    const rows = rowsPerStatement(22);

    expect(rows * 22).toBeLessThanOrEqual(60_000);
    expect(rows).toBe(2727);
  });

  it('fits every table that the index writes', () => {
    for (const columns of [8, 14, 22]) {
      expect(rowsPerStatement(columns) * columns).toBeLessThanOrEqual(65_535);
    }
  });

  it('rejects a non-positive column count', () => {
    expect(() => rowsPerStatement(0)).toThrow(/positive integer/);
    expect(() => rowsPerStatement(-1)).toThrow(/positive integer/);
  });
});
