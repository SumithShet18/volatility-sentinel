import type { Kline } from '@volsentry/schemas';

export const MINUTE_MS = 60_000;

/** Sample standard deviation (n-1 denominator). Returns null for fewer than two values. */
export function sampleStd(values: readonly number[]): number | null {
  if (values.length < 2) return null;
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  const variance =
    values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

export function mean(values: readonly number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/**
 * Realized volatility over the `minutes` one-minute returns ending at `endOpenTime`.
 * A return is only formed from two consecutive minutes; a window with too many
 * missing minutes returns null instead of pretending the gap was calm.
 */
export function realizedVolatility(
  closes: ReadonlyMap<number, number>,
  endOpenTime: number,
  minutes: number,
  minValidFraction: number,
): number | null {
  const returns: number[] = [];

  for (let offset = 0; offset < minutes; offset += 1) {
    const minute = endOpenTime - offset * MINUTE_MS;
    const previous = closes.get(minute - MINUTE_MS);
    const current = closes.get(minute);
    if (previous === undefined || current === undefined || previous <= 0 || current <= 0) {
      continue;
    }
    returns.push(Math.log(current / previous));
  }

  if (returns.length / minutes < minValidFraction) return null;
  return sampleStd(returns);
}

/** RiskMetrics EWMA volatility. A gap restarts the estimator from the current return. */
export function nextEwma(
  previous: number | null,
  logReturn: number,
  lambda: number,
  continuous: boolean,
): number {
  if (!continuous || previous === null) {
    return Math.abs(logReturn);
  }
  const previousVariance = previous * previous;
  const variance = lambda * previousVariance + (1 - lambda) * logReturn * logReturn;
  return Math.sqrt(variance);
}

/** Parkinson volatility over a contiguous candle window. */
export function parkinsonVolatility(
  candles: ReadonlyMap<number, Kline>,
  endOpenTime: number,
  windowMinutes: number,
  minValidFraction: number,
): number | null {
  const samples: number[] = [];

  for (let offset = 0; offset < windowMinutes; offset += 1) {
    const candle = candles.get(endOpenTime - offset * MINUTE_MS);
    if (!candle || candle.low <= 0 || candle.high < candle.low) continue;
    samples.push(Math.log(candle.high / candle.low) ** 2);
  }

  if (samples.length / windowMinutes < minValidFraction) return null;
  return Math.sqrt(mean(samples) / (4 * Math.log(2)));
}

/** Current quote volume divided by the mean quote volume of the preceding window. */
export function volumeRatio(
  quotes: ReadonlyMap<number, number>,
  endOpenTime: number,
  windowMinutes: number,
  minValidFraction: number,
): number | null {
  const samples: number[] = [];

  for (let offset = 1; offset <= windowMinutes; offset += 1) {
    const value = quotes.get(endOpenTime - offset * MINUTE_MS);
    if (value === undefined) continue;
    samples.push(value);
  }

  if (samples.length / windowMinutes < minValidFraction) return null;
  const average = mean(samples);
  if (average <= 0) return null;
  const current = quotes.get(endOpenTime);
  if (current === undefined) return null;
  return current / average;
}
