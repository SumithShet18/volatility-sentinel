import { createHash } from 'node:crypto';
import { canonicalJson } from '@volsentry/config';

/** Clamps to the closed interval [min, max]. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Rounds to `decimals` places, avoiding -0. */
export function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function mean(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

/** Sample standard deviation; null for fewer than two observations. */
export function sampleStd(values: readonly number[]): number | null {
  if (values.length < 2) return null;
  const average = mean(values);
  const variance =
    values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

/** Linear-interpolated percentile in [0, 100]. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const clamped = clamp(p, 0, 100);
  const position = (clamped / 100) * (sorted.length - 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower] ?? null;
  const weight = position - lower;
  return (sorted[lower] ?? 0) * (1 - weight) + (sorted[upper] ?? 0) * weight;
}

/** Percentage of observations at or below `value`. */
export function rankPercentile(values: readonly number[], value: number): number | null {
  if (values.length === 0) return null;
  const atOrBelow = values.filter((sample) => sample <= value).length;
  return (100 * atOrBelow) / values.length;
}

/** Median of a sample; null when empty. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[middle] ?? null;
  return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

export interface ClosePoint {
  /** Epoch milliseconds. */
  at: number;
  close: number;
}

export interface LogReturn {
  at: number;
  value: number;
}

/** Consecutive log returns; gaps stay gaps (no interpolation). */
export function logReturns(points: readonly ClosePoint[]): LogReturn[] {
  const returns: LogReturn[] = [];
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    if (!previous || !current || previous.close <= 0 || current.close <= 0) continue;
    returns.push({ at: current.at, value: Math.log(current.close / previous.close) });
  }
  return returns;
}

/** Pearson correlation of two equally-sized samples; null when undefined. */
export function pearson(xs: readonly number[], ys: readonly number[]): number | null {
  if (xs.length !== ys.length || xs.length < 2) return null;
  const meanX = mean(xs);
  const meanY = mean(ys);
  let covariance = 0;
  let varianceX = 0;
  let varianceY = 0;
  for (let index = 0; index < xs.length; index += 1) {
    const dx = (xs[index] ?? 0) - meanX;
    const dy = (ys[index] ?? 0) - meanY;
    covariance += dx * dy;
    varianceX += dx * dx;
    varianceY += dy * dy;
  }
  if (varianceX === 0 || varianceY === 0) return null;
  return covariance / Math.sqrt(varianceX * varianceY);
}

/** Aligns two return series on the same timestamp before correlating. */
export function alignedCorrelation(
  left: readonly LogReturn[],
  right: readonly LogReturn[],
): { correlation: number | null; samples: number } {
  const rightByAt = new Map(right.map((point) => [point.at, point.value]));
  const xs: number[] = [];
  const ys: number[] = [];
  for (const point of left) {
    const match = rightByAt.get(point.at);
    if (match === undefined) continue;
    xs.push(point.value);
    ys.push(match);
  }
  return { correlation: xs.length >= 2 ? pearson(xs, ys) : null, samples: xs.length };
}

/** Stable hash of a tool output, used for trace evidence. */
export function hashToolOutput(output: unknown): string {
  return createHash('sha256').update(canonicalJson(output)).digest('hex').slice(0, 16);
}

/** ISO string for a DB timestamp that may arrive as Date or string. */
export function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

/** Optional DB timestamp. */
export function toIsoOrNull(value: Date | string | null): string | null {
  return value === null ? null : toIso(value);
}

/** Whole minutes between two instants; never negative. */
export function minutesBetween(from: Date | string, to: Date | string): number {
  return Math.max(0, (Date.parse(toIso(to)) - Date.parse(toIso(from))) / 60_000);
}
