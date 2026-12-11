import { z } from 'zod';
import {
  containsTradingAdvice,
  findTradingAdvice,
  newsSourceSchema,
  riskAssessmentSchema,
  type Groundedness,
  type NewsSource,
  type RiskAssessment,
} from '@volsentry/schemas';
import type { InvocationStep } from './provider.js';
import { clamp } from './tools/stats.js';
import type { RiskScoringResult } from './tools/risk.js';
import type { ToolExecution } from './tools/types.js';

/** Numbers with optional thousands separators, a decimal part and a percent sign. */
const NUMERIC_TOKEN = /-?\d[\d,]*(?:\.\d+)?%?/g;
const ISO_TIMESTAMP =
  /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?\b/g;
const MONTH_DATE =
  /\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b/gi;
const MONTH_YEAR =
  /\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\.?\s+\d{4}\b/gi;
const DAY_MONTH_YEAR =
  /\b\d{1,2}(?:st|nd|rd|th)?\s+(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept|Sep|Oct|Nov|Dec)\.?,?\s+\d{4}\b/gi;
/** A bare calendar year is temporal, not a claim about the market. */
const STANDALONE_YEAR = /\b(?:19|20)\d{2}\b/g;
/**
 * A clock time such as `03:26` or `03:26:59 UTC`. Reports state when an
 * episode closed, and the deterministic headline uses the same notation, so a
 * time of day is never a numeric claim about the market.
 */
const CLOCK_TIME = /\b(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?(?:\s*(?:UTC|GMT|Z))?\b/g;

/** Minutes in a time unit, so a "24h" claim can match 1440 minutes of evidence. */
const MINUTES_PER_UNIT: Record<string, number> = {
  ms: 1 / 60_000,
  millisecond: 1 / 60_000,
  milliseconds: 1 / 60_000,
  s: 1 / 60,
  sec: 1 / 60,
  secs: 1 / 60,
  second: 1 / 60,
  seconds: 1 / 60,
  m: 1,
  min: 1,
  mins: 1,
  minute: 1,
  minutes: 1,
  h: 60,
  hr: 60,
  hrs: 60,
  hour: 60,
  hours: 60,
  d: 1_440,
  day: 1_440,
  days: 1_440,
};

const TIME_UNIT =
  /^\s*(milliseconds?|ms|seconds?|secs?|s|minutes?|mins?|min|m|hours?|hrs?|hr|h|days?|d)\b/i;

/** Removes dates so they are not mistaken for numeric claims. */
export function stripTemporal(text: string): string {
  return text
    .replace(ISO_TIMESTAMP, ' ')
    .replace(CLOCK_TIME, ' ')
    .replace(MONTH_DATE, ' ')
    .replace(DAY_MONTH_YEAR, ' ')
    .replace(MONTH_YEAR, ' ')
    .replace(STANDALONE_YEAR, ' ');
}

export function extractNumbers(text: string): string[] {
  return stripTemporal(text).match(NUMERIC_TOKEN) ?? [];
}

function parseToken(token: string): number {
  const cleaned = token.replaceAll(',', '').replace('%', '');
  return Number(cleaned);
}

/**
 * Compares a claimed number with an expected number. The tolerance is
 * relative to the expected value, with a small absolute floor. Zero has no
 * meaningful relative tolerance, so only an exact zero matches a zero: without
 * that rule a percent conversion (`60` -> `0.6` -> `0.006`) would sit inside
 * the absolute floor of a tool output of `0` and ground any number at all.
 */
function withinTolerance(value: number, expected: number, tolerance: number): boolean {
  if (expected === 0) return value === 0;
  const absolute = Math.max(tolerance, Math.abs(expected) * tolerance);
  return Math.abs(value - expected) <= absolute;
}

export interface GroundednessOptions {
  /** Relative tolerance; 0.01 accepts a 1% difference. */
  tolerance: number;
}

/**
 * Verifies every number in `text` against the numbers in that agent's tool
 * output. Percentages are also compared as fractions. Date-like strings are
 * ignored. The score is 1 when there is nothing to check or every number is
 * grounded.
 */
export function checkGroundedness(
  text: string,
  toolNumbers: readonly number[],
  options: GroundednessOptions,
): Groundedness {
  const stripped = stripTemporal(text);
  const tokens: string[] = [];
  const ungroundedNumbers: string[] = [];

  for (const match of stripped.matchAll(NUMERIC_TOKEN)) {
    const token = match[0];
    const value = parseToken(token);
    if (!Number.isFinite(value)) continue;
    tokens.push(token);
    const candidates = [value, value / 100];
    const unit = TIME_UNIT.exec(stripped.slice((match.index ?? 0) + token.length));
    const perUnit = unit === null ? undefined : MINUTES_PER_UNIT[unit[1].toLowerCase()];
    if (perUnit !== undefined) candidates.push(value * perUnit);
    const grounded = candidates.some((candidate) =>
      toolNumbers.some(
        (expected) =>
          withinTolerance(candidate, expected, options.tolerance) ||
          withinTolerance(candidate / 100, expected, options.tolerance),
      ),
    );
    if (!grounded) ungroundedNumbers.push(token);
  }

  const checkedNumbers = tokens.length;
  const score =
    checkedNumbers === 0 ? 1 : (checkedNumbers - ungroundedNumbers.length) / checkedNumbers;
  return { score, checkedNumbers, ungroundedNumbers };
}

/** Collects every numeric value from the tool outputs a specialist actually saw. */
export function toolNumbers(
  steps: readonly InvocationStep[] = [],
  executions: readonly ToolExecution[] = [],
): number[] {
  const outputs: unknown[] = [];
  for (const step of steps) {
    for (const call of step.toolCalls) {
      if (call.output !== undefined) outputs.push(call.output);
    }
  }
  for (const execution of executions) {
    if (execution.output !== undefined) outputs.push(execution.output);
  }
  return outputs.flatMap((output) => collectNumberValues(output));
}

/**
 * Accepts a citation only when its URL came from the grounded search tool's
 * metadata. A model cannot invent a source.
 */
export function checkCitations(
  sources: readonly NewsSource[],
  allowed: readonly NewsSource[],
): { accepted: NewsSource[]; rejected: string[] } {
  const allowedUrls = new Set(allowed.map((source) => source.url));
  const accepted: NewsSource[] = [];
  const rejected: string[] = [];
  for (const source of sources) {
    const parsed = newsSourceSchema.safeParse(source);
    if (!parsed.success || !allowedUrls.has(parsed.data.url)) {
      rejected.push(source.url);
      continue;
    }
    accepted.push(parsed.data);
  }
  return { accepted, rejected };
}

function outputSources(output: unknown): NewsSource[] {
  if (output === null || typeof output !== 'object' || !('sources' in output)) return [];
  const sources = (output as { sources?: unknown }).sources;
  if (!Array.isArray(sources)) return [];
  return sources.flatMap((source) => {
    const parsed = newsSourceSchema.safeParse(source);
    return parsed.success ? [parsed.data] : [];
  });
}

/** Reads the source metadata that the grounded search tool returned. */
export function newsSourcesFromInvocations(
  steps: readonly InvocationStep[] = [],
  executions: readonly ToolExecution[] = [],
): NewsSource[] {
  const found: NewsSource[] = [];

  for (const step of steps) {
    for (const call of step.toolCalls) {
      if (call.toolName === 'grounded_news_search') found.push(...outputSources(call.output));
    }
  }
  for (const execution of executions) {
    if (execution.name === 'grounded_news_search') found.push(...outputSources(execution.output));
  }

  const seen = new Set<string>();
  return found.filter((source) => {
    if (seen.has(source.url)) return false;
    seen.add(source.url);
    return true;
  });
}

const UNTRUSTED_OPEN = '<untrusted_data>';
const UNTRUSTED_CLOSE = '</untrusted_data>';

/**
 * Wraps external text in a delimited block and neutralises any attempt to close
 * the block early. Agents are told that everything inside is data.
 */
export function quoteUntrusted(text: string): string {
  const safe = text
    .replaceAll(UNTRUSTED_OPEN, '[untrusted_data]')
    .replaceAll(UNTRUSTED_CLOSE, '[/untrusted_data]');
  return `${UNTRUSTED_OPEN}\n${safe}\n${UNTRUSTED_CLOSE}`;
}

export function hasTradingAdvice(text: string): boolean {
  return containsTradingAdvice(text);
}

export function tradingAdviceMatches(text: string): string[] {
  return findTradingAdvice(text);
}

/** A risk adjustment must be an integer within the configured bound and justify itself. */
export function validateRiskAdjustment(
  candidate: { adjustment: number; justification: string },
  maxAdjustment: number,
): { adjustment: number; justification: string } | undefined {
  if (!Number.isInteger(candidate.adjustment)) return undefined;
  if (Math.abs(candidate.adjustment) > maxAdjustment) return undefined;
  if (candidate.justification.trim().length === 0) return undefined;
  return { adjustment: candidate.adjustment, justification: candidate.justification };
}

function levelFor(score: number, bands: RiskScoringResult['bands']) {
  if (score >= bands.critical) return 'Critical' as const;
  if (score >= bands.high) return 'High' as const;
  if (score >= bands.medium) return 'Medium' as const;
  return 'Low' as const;
}

/**
 * Applies the bounded LLM adjustment to the deterministic score. The schema
 * enforces `score = clamp(deterministic + adjustment, 0, 100)`.
 */
export function buildRiskAssessment(
  deterministic: RiskScoringResult,
  adjustment: number,
  justification: string,
): RiskAssessment {
  const final = clamp(deterministic.score + adjustment, 0, 100);
  return riskAssessmentSchema.parse({
    level: levelFor(final, deterministic.bands),
    score: final,
    deterministic: deterministic.score,
    adjustment,
    justification,
  });
}

const riskAdjustmentSchema = z
  .object({
    adjustment: z.number().int(),
    justification: z.string().min(1),
  })
  .strict();

export type RiskAdjustmentCandidate = z.infer<typeof riskAdjustmentSchema>;

export function parseRiskAdjustment(value: unknown): RiskAdjustmentCandidate | undefined {
  const parsed = riskAdjustmentSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

const MAX_DEPTH = 8;

function collectNumberValues(value: unknown, depth = 0): number[] {
  if (depth > MAX_DEPTH || value === null || value === undefined) return [];
  if (typeof value === 'number') return Number.isFinite(value) ? [value] : [];
  if (Array.isArray(value)) {
    return value.flatMap((entry) => collectNumberValues(entry, depth + 1));
  }
  if (typeof value === 'object') {
    return Object.values(value).flatMap((entry) => collectNumberValues(entry, depth + 1));
  }
  return [];
}
