import type { z } from 'zod';
import type { AppConfig } from '@volsentry/config';
import type { Symbol, Tier, Source } from '@volsentry/schemas';
import type { Queryable } from '../usage.js';
import type { NewsCache } from '../news/cache.js';
import type { NewsCreditLedger } from '../news/credits.js';
import type { NewsProvider } from '../news/types.js';
import { hashToolOutput } from './stats.js';

export const toolNames = [
  'get_alert_context',
  'get_detector_snapshot',
  'get_vol_stats',
  'get_baseline_distribution',
  'get_recent_alerts',
  'get_returns_multi_horizon',
  'get_volume_surge',
  'get_cross_asset_correlation',
  'find_similar_episodes',
  'recall_past_investigations',
  'grounded_news_search',
  'risk_score',
  'get_threshold_config',
] as const;

export type ToolName = (typeof toolNames)[number];

/** The alert a tool call is anchored to. Tools never read the wall clock. */
export interface AlertRef {
  alertId: string;
  symbol: Symbol;
  /** Alert timestamp; every tool treats it as "now". */
  ts: string;
  tier: Tier;
  episodeStart: string;
  source: Source;
}

export interface ToolContext {
  db: Queryable;
  config: AppConfig;
  alert: AlertRef;
  /** Injected so tests do not open sockets; defaults to global fetch. */
  fetch?: typeof fetch;
  /** Set by the executor so network tools can cancel. */
  signal?: AbortSignal;
  /**
   * News infrastructure. The tool database is SELECT-only, so the cache and
   * credit ledger are injected from the writable service connection.
   */
  news?: {
    provider?: NewsProvider;
    cache?: NewsCache;
    credits?: NewsCreditLedger;
    /**
     * Per-investigation provider-call allowance. The service creates one
     * object per investigation and shares it across every specialist run.
     */
    budget?: { remaining: number };
    /** Observability hooks; they never change the tool result. */
    onCredit?: (credits: number) => void;
    onCacheHit?: () => void;
    now?: () => Date;
  };
}

export interface ToolDefinition<I, O> {
  name: ToolName;
  description: string;
  inputSchema: z.ZodType<I>;
  outputSchema: z.ZodType<O>;
  run(input: I, ctx: ToolContext): Promise<O>;
}

/**
 * A tool with its generics erased so a heterogeneous registry can hold every
 * definition. `defineTool` is the only place that performs the cast.
 */
export interface ErasedTool {
  name: ToolName;
  description: string;
  inputSchema: z.ZodType<unknown>;
  outputSchema: z.ZodType<unknown>;
  run(input: unknown, ctx: ToolContext): Promise<unknown>;
}

/**
 * Narrows a definition for its own call sites while keeping the erased
 * signature available so a heterogeneous registry can hold it.
 */
export function defineTool<I, O>(
  definition: ToolDefinition<I, O>,
): ToolDefinition<I, O> & ErasedTool {
  return definition as ToolDefinition<I, O> & ErasedTool;
}

export class ToolInputError extends Error {
  constructor(
    public readonly tool: ToolName,
    message: string,
  ) {
    super(`${tool} rejected its input: ${message}`);
    this.name = 'ToolInputError';
  }
}

export class ToolOutputError extends Error {
  constructor(
    public readonly tool: ToolName,
    message: string,
  ) {
    super(`${tool} returned an invalid output: ${message}`);
    this.name = 'ToolOutputError';
  }
}

export class ToolTimeoutError extends Error {
  constructor(
    public readonly tool: ToolName,
    public readonly timeoutMs: number,
  ) {
    super(`${tool} timed out after ${timeoutMs}ms`);
    this.name = 'ToolTimeoutError';
  }
}

export class ToolExecutionError extends Error {
  constructor(
    public readonly tool: ToolName,
    message: string,
  ) {
    super(`${tool} failed: ${message}`);
    this.name = 'ToolExecutionError';
  }
}

/** A single recorded invocation, matching `toolInvocationSchema`. */
export interface ToolExecution {
  toolCallId: string;
  name: ToolName;
  args: Record<string, unknown>;
  output?: unknown;
  outputHash: string;
  latencyMs: number;
  ok: boolean;
  error?: string;
}

export interface ExecuteToolOptions {
  timeoutMs?: number;
  clock?: () => number;
  newCallId?: () => string;
}

function asArgs(input: unknown): Record<string, unknown> {
  if (input !== null && typeof input === 'object' && !Array.isArray(input)) {
    return input as Record<string, unknown>;
  }
  return {};
}

/**
 * Validates input, enforces the timeout and validates output. Failures are
 * returned as `ok: false` so a deterministic node can degrade instead of
 * throwing away the rest of the investigation.
 */
export async function executeTool(
  tool: ErasedTool,
  input: unknown,
  ctx: ToolContext,
  options: ExecuteToolOptions = {},
): Promise<ToolExecution> {
  const clock = options.clock ?? Date.now;
  const newCallId = options.newCallId ?? (() => crypto.randomUUID());
  const timeoutMs = options.timeoutMs ?? ctx.config.agents.tools.timeoutMs;
  const args = asArgs(input);
  const started = clock();

  const parsed = tool.inputSchema.safeParse(input);
  if (!parsed.success) {
    const error = new ToolInputError(tool.name, parsed.error.message).message;
    return {
      toolCallId: newCallId(),
      name: tool.name,
      args,
      outputHash: hashToolOutput({ ok: false, error }),
      latencyMs: 0,
      ok: false,
      error,
    };
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const output = await Promise.race([
      tool.run(parsed.data, { ...ctx, signal: controller.signal }),
      new Promise<never>((_, reject) => {
        controller.signal.addEventListener(
          'abort',
          () => reject(new ToolTimeoutError(tool.name, timeoutMs)),
          { once: true },
        );
      }),
    ]);

    const validated = tool.outputSchema.safeParse(output);
    if (!validated.success) {
      throw new ToolOutputError(tool.name, validated.error.message);
    }

    return {
      toolCallId: newCallId(),
      name: tool.name,
      args,
      output: validated.data,
      outputHash: hashToolOutput(validated.data),
      latencyMs: Math.max(0, clock() - started),
      ok: true,
    };
  } catch (error) {
    // A failed call still records a digest of its error so the trace hash is
    // never empty; the report schema requires a non-empty hash.
    const message = timedOut
      ? new ToolTimeoutError(tool.name, timeoutMs).message
      : error instanceof Error
        ? error.message
        : `${tool.name} failed: ${String(error)}`;
    return {
      toolCallId: newCallId(),
      name: tool.name,
      args,
      outputHash: hashToolOutput({ ok: false, error: message }),
      latencyMs: Math.max(0, clock() - started),
      ok: false,
      error: message,
    };
  } finally {
    clearTimeout(timer);
  }
}
