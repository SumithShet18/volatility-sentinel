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

/** Removes dates so they are not mistaken for numeric claims. */
export function stripTemporal(text: string): string {
  return text.replace(ISO_TIMESTAMP, ' ');
}

export function extractNumbers(text: string): string[] {
  return stripTemporal(text).match(NUMERIC_TOKEN) ?? [];
}

function parseToken(token: string): number {
  const cleaned = token.replaceAll(',', '').replace('%', '');
  return Number(cleaned);
}

function withinTolerance(value: number, expected: number, tolerance: number): boolean {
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
  const tokens = extractNumbers(text);
  const ungroundedNumbers: string[] = [];

  for (const token of tokens) {
    const value = parseToken(token);
    if (!Number.isFinite(value)) continue;
    const grounded = toolNumbers.some(
      (expected) =>
        withinTolerance(value, expected, options.tolerance) ||
        withinTolerance(value / 100, expected, options.tolerance),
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
