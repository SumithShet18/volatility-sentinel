import { generateText, Output, isStepCount, type LanguageModel, type ToolSet } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import type { AppConfig } from '@volsentry/config';
import type { z } from 'zod';
import {
  AllProvidersFailedError,
  BudgetExceededError,
  ProviderUnavailableError,
  type ProviderAttemptFailure,
} from './errors.js';
import {
  InvestigationBudget,
  computeCostUsd,
  type ModelPricing,
  type TokenUsage,
  type UsageStore,
} from './usage.js';

export type ProviderName = 'gemini' | 'openrouter';
export type AgentsConfig = AppConfig['agents'];

export interface ProviderAdapter {
  readonly name: ProviderName;
  model(modelId: string): LanguageModel;
}

/** Builds only the providers that have a key. Missing keys stay absent. */
export function createProviderAdapters(
  agents: AgentsConfig,
): Partial<Record<ProviderName, ProviderAdapter>> {
  const adapters: Partial<Record<ProviderName, ProviderAdapter>> = {};

  if (agents.secrets.geminiApiKey) {
    const google = createGoogleGenerativeAI({ apiKey: agents.secrets.geminiApiKey });
    adapters.gemini = { name: 'gemini', model: (modelId) => google(modelId) };
  }
  if (agents.secrets.openrouterApiKey) {
    const openrouter = createOpenRouter({ apiKey: agents.secrets.openrouterApiKey });
    adapters.openrouter = { name: 'openrouter', model: (modelId) => openrouter(modelId) };
  }

  return adapters;
}

export interface ToolCallRecord {
  toolName: string;
  input: unknown;
}

export interface ToolResultRecord {
  toolName: string;
  output: unknown;
}

/** One tool decision from a model step, with its result once the step finished. */
export interface InvocationToolCall {
  toolCallId: string;
  toolName: string;
  input: unknown;
  output?: unknown;
}

/** A single `generateText` step: its tool calls and the tokens that step used. */
export interface InvocationStep {
  toolCalls: InvocationToolCall[];
  usage: TokenUsage;
}

export interface AgentRequest<T> {
  node: string;
  instructions: string;
  prompt: string;
  schema?: z.ZodType<T>;
  tools?: ToolSet;
  maxSteps?: number;
  role?: 'worker' | 'judge';
  temperature?: number;
  maxOutputTokens?: number;
  /** External caller abort (shutdown, HTTP cancellation). */
  signal?: AbortSignal;
}

export interface AgentCompletion<T> {
  output: T;
  text: string;
  provider: ProviderName;
  model: string;
  usage: TokenUsage & { costUsd: number };
  latencyMs: number;
  toolCalls: ToolCallRecord[];
  toolResults: ToolResultRecord[];
  /** Model steps in order; the graph turns these into `agent_traces` rows. */
  steps: InvocationStep[];
  attempts: number;
}

export interface Invocation {
  text: string;
  output: unknown;
  usage: TokenUsage;
  toolCalls: ToolCallRecord[];
  toolResults: ToolResultRecord[];
  steps: InvocationStep[];
}

export interface InvokeOptions {
  adapter: ProviderAdapter;
  modelId: string;
  request: AgentRequest<unknown>;
  signal: AbortSignal;
  maxOutputTokens: number;
}

export type InvokeFn = (options: InvokeOptions) => Promise<Invocation>;

interface StepLike {
  toolCalls?: ReadonlyArray<{ toolCallId?: string; toolName: string; input: unknown }>;
  toolResults?: ReadonlyArray<{ toolCallId?: string; toolName: string; output: unknown }>;
  usage?: { inputTokens?: number; outputTokens?: number };
}

interface ResultLike {
  text: string;
  output: unknown;
  toolCalls: ReadonlyArray<{ toolName: string; input: unknown }>;
  toolResults: ReadonlyArray<{ toolName: string; output: unknown }>;
  usage: { inputTokens?: number; outputTokens?: number };
  steps?: ReadonlyArray<StepLike>;
}

function mapStep(step: StepLike, index: number): InvocationStep {
  const results = step.toolResults ?? [];
  const toolCalls = (step.toolCalls ?? []).map((call, callIndex) => {
    const byId =
      call.toolCallId === undefined
        ? undefined
        : results.find((result) => result.toolCallId === call.toolCallId);
    const result =
      byId ??
      results.find((candidate) => candidate.toolName === call.toolName) ??
      results[callIndex];
    return {
      toolCallId: call.toolCallId ?? `${index}-${callIndex}-${call.toolName}`,
      toolName: call.toolName,
      input: call.input,
      ...(result === undefined ? {} : { output: result.output }),
    };
  });

  return {
    toolCalls,
    usage: {
      inputTokens: step.usage?.inputTokens ?? 0,
      outputTokens: step.usage?.outputTokens ?? 0,
    },
  };
}

function toInvocation(result: ResultLike): Invocation {
  return {
    text: result.text,
    output: result.output,
    usage: {
      inputTokens: result.usage.inputTokens ?? 0,
      outputTokens: result.usage.outputTokens ?? 0,
    },
    toolCalls: result.toolCalls.map((call) => ({ toolName: call.toolName, input: call.input })),
    toolResults: result.toolResults.map((tool) => ({
      toolName: tool.toolName,
      output: tool.output,
    })),
    steps: (result.steps ?? []).map(mapStep),
  };
}

/** Default invoker: one AI SDK `generateText` call, optionally structured. */
export const aiInvoke: InvokeFn = async ({
  adapter,
  modelId,
  request,
  signal,
  maxOutputTokens,
}) => {
  const common = {
    model: adapter.model(modelId),
    instructions: request.instructions,
    prompt: request.prompt,
    maxOutputTokens,
    temperature: request.temperature,
    abortSignal: signal,
    ...(request.tools
      ? { tools: request.tools, stopWhen: isStepCount(request.maxSteps ?? 4) }
      : {}),
  };

  if (request.schema) {
    const result = await generateText({
      ...common,
      output: Output.object({ schema: request.schema }),
    });
    return toInvocation(result);
  }

  const result = await generateText(common);
  return toInvocation({ ...result, output: result.text });
};

export interface AgentRunnerOptions {
  agents: AgentsConfig;
  providers: Partial<Record<ProviderName, ProviderAdapter>>;
  usageStore: UsageStore;
  investigationId: string;
  budget?: InvestigationBudget;
  /** Overridable for deterministic tests; defaults to the AI SDK. */
  invoke?: InvokeFn;
  clock?: () => number;
  newCallId?: () => string;
}

function providerOrder(primary: ProviderName, fallback: ProviderName): ProviderName[] {
  return primary === fallback ? [primary] : [primary, fallback];
}

function modelFor(agents: AgentsConfig, provider: ProviderName, role: 'worker' | 'judge'): string {
  if (role === 'judge' && provider === agents.primaryProvider) return agents.models.judge;
  return agents.models[provider];
}

/**
 * Calls the primary provider, falls back once, enforces node/total timeouts and
 * records every successful call in the usage ledger. A budget error is never
 * retried against the fallback because it applies to the whole investigation.
 */
export class AgentRunner {
  private readonly options: Required<Pick<AgentRunnerOptions, 'invoke' | 'clock' | 'newCallId'>> &
    AgentRunnerOptions;
  private readonly budget: InvestigationBudget;

  constructor(options: AgentRunnerOptions) {
    this.options = {
      ...options,
      invoke: options.invoke ?? aiInvoke,
      clock: options.clock ?? Date.now,
      newCallId: options.newCallId ?? (() => crypto.randomUUID()),
    };
    this.budget =
      options.budget ??
      new InvestigationBudget(
        {
          maxLlmCalls: options.agents.budgets.maxLlmCalls,
          maxTokens: options.agents.budgets.maxTokens,
          totalTimeoutMs: options.agents.budgets.totalTimeoutMs,
        },
        this.options.clock,
      );
  }

  async run<T>(request: AgentRequest<T> & { schema: z.ZodType<T> }): Promise<AgentCompletion<T>> {
    const result = await this.execute(request);
    return { ...result, output: result.output as T };
  }

  async runText(request: AgentRequest<never>): Promise<AgentCompletion<string>> {
    const result = await this.execute(request);
    return { ...result, output: result.text };
  }

  private async execute(request: AgentRequest<unknown>): Promise<AgentCompletion<unknown>> {
    const { agents, providers, usageStore, investigationId } = this.options;
    const role = request.role ?? 'worker';
    const maxOutputTokens = request.maxOutputTokens ?? agents.budgets.maxOutputTokens;
    const budget = this.budget;

    const failures: ProviderAttemptFailure[] = [];
    let attempts = 0;

    for (const provider of providerOrder(agents.primaryProvider, agents.fallbackProvider)) {
      const adapter = providers[provider];
      const model = modelFor(agents, provider, role);

      if (!adapter) {
        failures.push({
          provider,
          model,
          error: new ProviderUnavailableError(provider).message,
        });
        continue;
      }

      budget.beginCall(maxOutputTokens);
      attempts += 1;

      const reservedUsd = agents.budgets.maxCostPerCallUsd;
      const now = new Date(this.options.clock());
      const reserved = await usageStore.reserve(reservedUsd, agents.budgets.dailyUsd, now);
      if (!reserved) {
        throw new BudgetExceededError(
          'cost',
          `Daily LLM cost cap of $${agents.budgets.dailyUsd} would be exceeded`,
        );
      }

      const remainingMs = budget.remainingTimeMs();
      if (remainingMs <= 0) {
        await usageStore.release(reservedUsd, now);
        throw new BudgetExceededError(
          'time',
          `Investigation exceeded its ${agents.budgets.totalTimeoutMs}ms wall-clock budget`,
        );
      }

      const timeoutMs = Math.min(agents.budgets.nodeTimeoutMs, remainingMs);
      const signals = [AbortSignal.timeout(timeoutMs)];
      if (request.signal) signals.push(request.signal);
      const signal = signals.length === 1 ? signals[0]! : AbortSignal.any(signals);

      const started = this.options.clock();
      try {
        const invocation = await this.options.invoke({
          adapter,
          modelId: model,
          request,
          signal,
          maxOutputTokens,
        });
        const latencyMs = Math.max(0, this.options.clock() - started);
        const pricing: ModelPricing = agents.pricing[provider];
        const costUsd = computeCostUsd(invocation.usage, pricing);

        budget.recordUsage(invocation.usage);
        await usageStore.commit(reservedUsd, {
          callId: this.options.newCallId(),
          investigationId,
          node: request.node,
          provider,
          model,
          inputTokens: invocation.usage.inputTokens,
          outputTokens: invocation.usage.outputTokens,
          costUsd,
          latencyMs,
          createdAt: new Date(this.options.clock()).toISOString(),
        });

        return {
          output: invocation.output,
          text: invocation.text,
          provider,
          model,
          usage: { ...invocation.usage, costUsd },
          latencyMs,
          toolCalls: invocation.toolCalls,
          toolResults: invocation.toolResults,
          steps: invocation.steps,
          attempts,
        };
      } catch (error) {
        await usageStore.release(reservedUsd, now);
        if (error instanceof BudgetExceededError) throw error;
        if (request.signal?.aborted) throw error;

        failures.push({
          provider,
          model,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    throw new AllProvidersFailedError(failures);
  }
}
