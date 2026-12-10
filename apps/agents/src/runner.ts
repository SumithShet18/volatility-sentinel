import {
  AgentRunner,
  InvestigationBudget,
  PostgresHandoffStore,
  PostgresInvestigationEventStore,
  PostgresInvestigationStore,
  PostgresNewsCache,
  PostgresNewsCreditLedger,
  PostgresPlanStore,
  PostgresTraceStore,
  PostgresUsageStore,
  buildInvestigationGraph,
  buildInvestigationReport,
  createAgentReporterRunner,
  createAgentRiskAssessorRunner,
  createAgentSpecialistRunner,
  createAgentSupervisorRunner,
  createProviderAdapters,
  runInvestigation,
  selectNewsProvider,
  type AlertSignal,
  type InvestigationStore,
  type InvokeFn,
  type NewsCache,
  type NewsCreditLedger,
  type NewsProvider,
  type Queryable,
} from '@volsentry/agents-core';
import { configVersion, type AppConfig } from '@volsentry/config';
import type { InvestigationReport, Source } from '@volsentry/schemas';
import type { InvestigationEventInput, StoredInvestigationEvent } from '@volsentry/agents-core';
import type { AgentsMetrics } from './metrics.js';
import { readRoutingSignals } from './signals.js';

export type Trigger = 'alert' | 'manual';

export interface InvestigationRunInput {
  alert: AlertSignal;
  source: Source;
  trigger: Trigger;
  /** Defaults to the alert id; manual requests pass a request-scoped id. */
  investigationId?: string;
}

export interface AgentsRunnerOptions {
  config: AppConfig;
  /** Writable service connection for plans, traces, usage, reports and credits. */
  db: Queryable;
  /** SELECT-only connection handed to agent tools. */
  toolDb: Queryable;
  store?: InvestigationStore;
  /** Called for every live progress event, after it has been stored. */
  publishEvent?: (event: StoredInvestigationEvent) => Promise<void>;
  publish: (report: InvestigationReport) => Promise<void>;
  notify: (report: InvestigationReport) => Promise<void>;
  metrics?: AgentsMetrics;
  checkpointer?: Parameters<typeof buildInvestigationGraph>[1];
  news?: {
    provider: NewsProvider | null;
    cache: NewsCache;
    credits: NewsCreditLedger;
  };
  providers?: ReturnType<typeof createProviderAdapters>;
  /** Injected by tests; defaults to the AI SDK. */
  invoke?: InvokeFn;
  now?: () => Date;
  clock?: () => number;
  newId?: () => string;
  logger?: { warn: (obj: object, message: string) => void };
}

export interface InvestigationRunner {
  run(input: InvestigationRunInput): Promise<InvestigationReport>;
}

/**
 * Wires one investigation: a fresh per-investigation budget and news allowance,
 * model-backed specialists, Postgres stores, report assembly, persistence,
 * publication and notification. A new graph is cheap and keeps the shared news
 * counter and LLM budget scoped to exactly one alert.
 */
export function createInvestigationRunner(options: AgentsRunnerOptions): InvestigationRunner {
  const { config } = options;
  const clock = options.clock ?? Date.now;
  const now = options.now ?? (() => new Date(clock()));
  const store = options.store ?? new PostgresInvestigationStore(options.db);
  const events = new PostgresInvestigationEventStore(options.db);
  const providers = options.providers ?? createProviderAdapters(config.agents);

  return {
    async run(input) {
      const { alert, source, trigger } = input;
      const investigationId = input.investigationId ?? alert.alertId;
      const policyVersion = configVersion({
        routing: config.agents.routing,
        guardrails: config.agents.guardrails,
      });

      const provider =
        options.news?.provider ??
        selectNewsProvider({
          settings: config.agents.news,
          mode: source === 'replay' ? 'replay' : 'live',
          ...(config.agents.secrets.tavilyApiKey === undefined
            ? {}
            : { apiKey: config.agents.secrets.tavilyApiKey }),
          now,
        });
      const cache = options.news?.cache ?? new PostgresNewsCache(options.db);
      const credits = options.news?.credits ?? new PostgresNewsCreditLedger(options.db);
      const newsBudget = { remaining: config.agents.news.maxCallsPerInvestigation };

      const usageStore = new PostgresUsageStore(options.db, now);
      const budget = new InvestigationBudget(
        {
          maxLlmCalls: config.agents.budgets.maxLlmCalls,
          maxTokens: config.agents.budgets.maxTokens,
          totalTimeoutMs: config.agents.budgets.totalTimeoutMs,
        },
        clock,
      );
      const runner = new AgentRunner({
        agents: config.agents,
        providers,
        usageStore,
        investigationId,
        budget,
        clock,
        ...(options.invoke === undefined ? {} : { invoke: options.invoke }),
        ...(options.newId === undefined ? {} : { newCallId: options.newId }),
      });

      const agentOptions = {
        runner,
        source,
        toolContext: {
          db: options.toolDb,
          config,
          news: {
            ...(provider === null ? {} : { provider }),
            cache,
            credits,
            budget: newsBudget,
            now,
            onCredit: (amount: number) => options.metrics?.newsCredits.inc(amount),
            onCacheHit: () => options.metrics?.newsCacheHits.inc(),
          },
        },
      };

      const specialist = createAgentSpecialistRunner(agentOptions);
      const supervisor = createAgentSupervisorRunner(agentOptions);
      const riskAssessor = createAgentRiskAssessorRunner(agentOptions);
      const reporter = createAgentReporterRunner(agentOptions);

      /**
       * Stores one progress event and hands it to the stream publisher. The
       * store comes first, so the database holds the event even when the
       * broker is briefly unavailable.
       */
      const emitEvent = async (event: InvestigationEventInput): Promise<void> => {
        const stored = await events.append(event);
        if (options.publishEvent) await options.publishEvent(stored);
      };

      const graph = buildInvestigationGraph(
        {
          specialist,
          supervisor,
          riskAssessor,
          reporter,
          plans: new PostgresPlanStore(options.db),
          traces: new PostgresTraceStore(options.db),
          handoffs: new PostgresHandoffStore(options.db),
          routing: config.agents.routing,
          risk: {
            weights: config.agents.tools.risk.weights,
            bands: config.agents.tools.risk.bands,
            highZ: config.detector.highZ,
            peerDenominator: Math.max(1, config.binance.symbols.length - 1),
          },
          guardrails: config.agents.guardrails,
          policyVersion,
          events: { emit: emitEvent },
          now,
          ...(options.newId === undefined ? {} : { newId: options.newId }),
        },
        options.checkpointer,
      );

      const startedAt = now();
      const startedMs = clock();
      const signals = await readRoutingSignals(options.db, alert, provider !== null);

      try {
        const state = await runInvestigation(
          graph,
          { alert, signals, trigger, investigationId },
          investigationId,
        );
        const report = buildInvestigationReport({
          investigationId,
          trigger,
          createdAt: startedAt.toISOString(),
          state,
          durationMs: Math.max(0, clock() - startedMs),
        });

        await store.save(report, source);
        const status = report.degradedFlags.length > 0 ? 'degraded' : 'completed';
        options.metrics?.investigations.inc({ status, trigger });
        options.metrics?.duration.observe({ status }, report.durationMs);
        options.metrics?.llmTokens.inc(report.usage.tokens);
        options.metrics?.llmCostUsd.inc(report.usage.costUsd);

        await emitEvent({
          investigationId,
          alertId: alert.alertId,
          symbol: alert.symbol,
          type: 'completed',
          stage: status === 'degraded' ? 'degraded' : 'completed',
          node: null,
          summary: `The investigation finished with risk ${report.risk.level} (${report.risk.score}/100).`,
          degraded: status === 'degraded',
          payload: {
            riskLevel: report.risk.level,
            riskScore: report.risk.score,
            degradedFlags: report.degradedFlags,
          },
          ts: now().toISOString(),
        });

        await options.publish(report);
        await options.notify(report);
        return report;
      } catch (error) {
        options.metrics?.investigations.inc({ status: 'failed', trigger });
        await emitEvent({
          investigationId,
          alertId: alert.alertId,
          symbol: alert.symbol,
          type: 'failed',
          stage: 'failed',
          node: null,
          summary: `The investigation failed: ${error instanceof Error ? error.message : String(error)}`,
          degraded: true,
          payload: { error: error instanceof Error ? error.message : String(error) },
          ts: now().toISOString(),
        }).catch(() => undefined);
        throw error;
      }
    },
  };
}
