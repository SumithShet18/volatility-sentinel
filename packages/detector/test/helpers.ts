import type { Kline, Symbol } from '@volsentry/schemas';
import type { DetectorSettings } from '../src/types.js';
import { MINUTE_MS } from '../src/features.js';

export const BASE_TIME = Date.parse('2022-05-09T00:00:00.000Z');

export function buildKlines(
  closes: readonly number[],
  options: { symbol?: Symbol; startTime?: number; quoteVolumes?: readonly number[] } = {},
): Kline[] {
  const symbol = options.symbol ?? 'BTCUSDT';
  const startTime = options.startTime ?? BASE_TIME;

  return closes.map((close, index) => {
    const openTime = startTime + index * MINUTE_MS;
    const open = index === 0 ? close : closes[index - 1]!;
    const high = Math.max(open, close) * 1.0002;
    const low = Math.min(open, close) * 0.9998;
    const quoteVolume = options.quoteVolumes?.[index] ?? 1000 + index;
    return {
      symbol,
      openTime,
      closeTime: openTime + MINUTE_MS - 1,
      open,
      high,
      low,
      close,
      volume: quoteVolume / close,
      quoteVolume,
      trades: 10,
      isClosed: true,
      ingestTime: openTime + MINUTE_MS + 250,
    };
  });
}

/** Prices with alternating small returns, producing a low, stable baseline. */
export function calmCloses(count: number, amplitude = 0.0006, start = 30_000): number[] {
  const closes: number[] = [start];
  for (let index = 1; index < count; index += 1) {
    const sign = index % 2 === 0 ? 1 : -1;
    closes.push(closes[index - 1]! * (1 + sign * amplitude));
  }
  return closes;
}

export function testSettings(overrides: Partial<DetectorSettings> = {}): DetectorSettings {
  return {
    baselineWindowMinutes: 60,
    baselineGridMinutes: 15,
    baselinePoints: 4,
    minBaselinePoints: 2,
    minValidFraction: 0.8,
    minStdRatio: 0.1,
    ewmaLambda: 0.94,
    elevatedZ: 2,
    highZ: 5,
    exitZ: 0.5,
    exitConfirmMinutes: 2,
    cooldownMinutes: 30,
    floors: { default: 0 },
    ...overrides,
  };
}
