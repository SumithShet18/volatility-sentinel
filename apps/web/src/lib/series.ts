import type { Candle, Symbol } from './api';

export interface VolatilityPoint {
  openTime: number;
  close: number;
  volatility: number | null;
}

function logReturns(candles: readonly Candle[]): Array<{ openTime: number; value: number }> {
  const returns: Array<{ openTime: number; value: number }> = [];
  for (let index = 1; index < candles.length; index += 1) {
    const previous = candles[index - 1];
    const current = candles[index];
    if (!previous || !current || previous.close <= 0 || current.close <= 0) continue;
    returns.push({
      openTime: current.openTime,
      value: Math.log(current.close / previous.close),
    });
  }
  return returns;
}

/**
 * Computes a trailing standard deviation of one-minute log returns. This is a
 * display-side estimate over archived candles; it is not the detector output.
 */
export function realizedVolatility(candles: readonly Candle[], window = 15): VolatilityPoint[] {
  const returns = logReturns(candles);
  const closeByTime = new Map(candles.map((candle) => [candle.openTime, candle.close]));
  const points: VolatilityPoint[] = [];

  for (let index = 0; index < returns.length; index += 1) {
    const slice = returns.slice(Math.max(0, index - window + 1), index + 1);
    const mean = slice.reduce((sum, item) => sum + item.value, 0) / slice.length;
    const variance = slice.reduce((sum, item) => sum + (item.value - mean) ** 2, 0) / slice.length;
    points.push({
      openTime: returns[index]?.openTime ?? 0,
      close: closeByTime.get(returns[index]?.openTime ?? 0) ?? 0,
      volatility: slice.length === window ? Math.sqrt(variance) : null,
    });
  }

  return points;
}

/** Normalises one or more candle series to 100 at their first close. */
export function normaliseSeries(
  series: Partial<Record<Symbol, readonly Candle[]>>,
): Array<Record<string, number | string>> {
  const bases = new Map<Symbol, number>();
  for (const [symbol, candles] of Object.entries(series) as Array<
    [Symbol, readonly Candle[] | undefined]
  >) {
    const first = candles?.find((candle) => candle.close > 0);
    if (first) bases.set(symbol, first.close);
  }

  const byTime = new Map<number, Record<string, number | string>>();
  for (const [symbol, candles] of Object.entries(series) as Array<
    [Symbol, readonly Candle[] | undefined]
  >) {
    const base = bases.get(symbol);
    if (!base) continue;
    for (const candle of candles ?? []) {
      const row = byTime.get(candle.openTime) ?? { openTime: candle.openTime };
      row[symbol] = (candle.close / base) * 100;
      byTime.set(candle.openTime, row);
    }
  }

  return [...byTime.values()]
    .filter((row) => Object.keys(row).length > 1)
    .sort((a, b) => Number(a.openTime) - Number(b.openTime));
}

export interface ForwardReturns {
  entry: number | null;
  h1: number | null;
  h4: number | null;
  h24: number | null;
}

const HORIZONS: Array<[keyof Omit<ForwardReturns, 'entry'>, number]> = [
  ['h1', 60 * 60_000],
  ['h4', 4 * 60 * 60_000],
  ['h24', 24 * 60 * 60_000],
];

/** Forward returns from the first candle at or after the event time. */
export function forwardReturns(candles: readonly Candle[], eventTs: string): ForwardReturns {
  const eventTime = new Date(eventTs).getTime();
  if (Number.isNaN(eventTime)) return { entry: null, h1: null, h4: null, h24: null };

  const entry = candles.find((candle) => candle.openTime >= eventTime);
  if (!entry) return { entry: null, h1: null, h4: null, h24: null };

  const at = (offset: number): number | null => {
    const target = entry.openTime + offset;
    const match = candles.find((candle) => candle.openTime === target);
    return match ? (match.close / entry.close - 1) * 100 : null;
  };

  return {
    entry: entry.close,
    h1: at(HORIZONS[0][1]),
    h4: at(HORIZONS[1][1]),
    h24: at(HORIZONS[2][1]),
  };
}

export interface CandleSummary {
  rows: number;
  first: string | null;
  last: string | null;
  minClose: number | null;
  maxClose: number | null;
  maxAbsReturn: number | null;
}

export function summariseCandles(candles: readonly Candle[]): CandleSummary {
  if (candles.length === 0) {
    return { rows: 0, first: null, last: null, minClose: null, maxClose: null, maxAbsReturn: null };
  }

  let minClose = Infinity;
  let maxClose = -Infinity;
  let maxAbsReturn = 0;
  for (let index = 0; index < candles.length; index += 1) {
    const candle = candles[index];
    if (!candle) continue;
    minClose = Math.min(minClose, candle.close);
    maxClose = Math.max(maxClose, candle.close);
    const previous = candles[index - 1];
    if (previous && previous.close > 0) {
      maxAbsReturn = Math.max(maxAbsReturn, Math.abs(candle.close / previous.close - 1));
    }
  }

  return {
    rows: candles.length,
    first: new Date(candles[0]?.openTime ?? 0).toISOString(),
    last: new Date(candles[candles.length - 1]?.openTime ?? 0).toISOString(),
    minClose,
    maxClose,
    maxAbsReturn,
  };
}

export interface VolatilityHeatmap {
  rows: string[];
  columns: number[];
  /** Day-of-week x hour standard deviation of 1-minute log returns, in bp. */
  matrix: Array<Array<number | null>>;
  samples: number;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * Groups one-minute log returns by UTC day-of-week and hour, then reports the
 * standard deviation of returns in each bucket. This describes archived
 * candles; it is not the detector's 15-minute realized volatility.
 */
export function volatilityHeatmap(candles: readonly Candle[]): VolatilityHeatmap {
  const buckets = new Map<string, number[]>();
  let samples = 0;

  for (let index = 1; index < candles.length; index += 1) {
    const previous = candles[index - 1];
    const current = candles[index];
    if (!previous || !current || previous.close <= 0 || current.close <= 0) continue;
    const date = new Date(current.openTime);
    const day = (date.getUTCDay() + 6) % 7;
    const key = `${day}:${date.getUTCHours()}`;
    const bucket = buckets.get(key) ?? [];
    bucket.push(Math.log(current.close / previous.close));
    buckets.set(key, bucket);
    samples += 1;
  }

  const matrix = WEEKDAYS.map((_, day) =>
    Array.from({ length: 24 }, (_, hour) => {
      const values = buckets.get(`${day}:${hour}`);
      if (!values || values.length < 2) return null;
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
      const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
      return Math.sqrt(variance) * 10_000;
    }),
  );

  return {
    rows: WEEKDAYS,
    columns: Array.from({ length: 24 }, (_, hour) => hour),
    matrix,
    samples,
  };
}

export interface DrawdownPoint {
  openTime: number;
  close: number;
  drawdown: number;
}

export interface DrawdownSeries {
  maxDrawdown: number;
  points: DrawdownPoint[];
}

/** Running peak-to-trough drawdown of stored candle closes. */
export function drawdownSeries(candles: readonly Candle[]): DrawdownSeries {
  let peak = 0;
  let maxDrawdown = 0;
  const points: DrawdownPoint[] = [];

  for (const candle of candles) {
    if (!Number.isFinite(candle.close) || candle.close <= 0) continue;
    peak = Math.max(peak, candle.close);
    const drawdown = peak > 0 ? candle.close / peak - 1 : 0;
    maxDrawdown = Math.min(maxDrawdown, drawdown);
    points.push({ openTime: candle.openTime, close: candle.close, drawdown });
  }

  return { maxDrawdown, points };
}

export interface CorrelationMatrix {
  symbols: Symbol[];
  /** Pearson correlation of aligned one-minute log returns. */
  matrix: Array<Array<number | null>>;
  samples: number;
}

/** Pairwise Pearson correlation of one-minute log returns across symbols. */
export function correlationMatrix(
  series: Partial<Record<Symbol, readonly Candle[]>>,
): CorrelationMatrix {
  const symbols = (Object.keys(series) as Symbol[]).filter(
    (symbol) => (series[symbol]?.length ?? 0) > 1,
  );
  const returns = new Map<Symbol, Map<number, number>>();
  for (const symbol of symbols) {
    const rows = series[symbol] ?? [];
    const values = new Map<number, number>();
    for (let index = 1; index < rows.length; index += 1) {
      const previous = rows[index - 1];
      const current = rows[index];
      if (!previous || !current || previous.close <= 0 || current.close <= 0) continue;
      values.set(current.openTime, Math.log(current.close / previous.close));
    }
    returns.set(symbol, values);
  }

  const matrix = symbols.map((left) =>
    symbols.map((right) => {
      if (left === right) return 1;
      const a = returns.get(left);
      const b = returns.get(right);
      if (!a || !b) return null;
      const shared = [...a.keys()].filter((key) => b.has(key));
      if (shared.length < 2) return null;
      const xs = shared.map((key) => a.get(key) as number);
      const ys = shared.map((key) => b.get(key) as number);
      const meanX = xs.reduce((sum, value) => sum + value, 0) / xs.length;
      const meanY = ys.reduce((sum, value) => sum + value, 0) / ys.length;
      let covariance = 0;
      let varianceX = 0;
      let varianceY = 0;
      for (let index = 0; index < shared.length; index += 1) {
        const dx = (xs[index] as number) - meanX;
        const dy = (ys[index] as number) - meanY;
        covariance += dx * dy;
        varianceX += dx * dx;
        varianceY += dy * dy;
      }
      if (varianceX === 0 || varianceY === 0) return null;
      return covariance / Math.sqrt(varianceX * varianceY);
    }),
  );

  const samples = symbols.length > 1 ? (returns.get(symbols[0])?.size ?? 0) : 0;
  return { symbols, matrix, samples };
}
