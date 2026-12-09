import { Counter, Histogram, Registry } from 'prom-client';

export interface AgentsMetrics {
  registry: Registry;
  investigations: Counter<'status' | 'trigger'>;
  duration: Histogram<'status'>;
  llmTokens: Counter;
  llmCostUsd: Counter;
  newsCredits: Counter;
  newsCacheHits: Counter;
}

/**
 * Agents-service metrics. News credits are counted here rather than in the
 * provider so the same counter covers Tavily calls made by any specialist.
 */
export function createAgentsMetrics(): AgentsMetrics {
  const registry = new Registry();
  const investigations = new Counter({
    name: 'agents_investigations_total',
    help: 'Investigation runs by terminal status',
    labelNames: ['status', 'trigger'],
    registers: [registry],
  });
  const duration = new Histogram({
    name: 'agents_investigation_duration_ms',
    help: 'Wall-clock duration of an investigation',
    labelNames: ['status'],
    buckets: [250, 500, 1000, 2500, 5000, 10_000, 30_000, 60_000, 120_000],
    registers: [registry],
  });
  const llmTokens = new Counter({
    name: 'agents_llm_tokens_total',
    help: 'Tokens reported in persisted investigation reports',
    registers: [registry],
  });
  const llmCostUsd = new Counter({
    name: 'agents_llm_cost_usd_total',
    help: 'Measured LLM cost reported in persisted investigation reports',
    registers: [registry],
  });
  const newsCredits = new Counter({
    name: 'agents_news_credits_total',
    help: 'Paid news provider credits consumed',
    registers: [registry],
  });
  const newsCacheHits = new Counter({
    name: 'agents_news_cache_hits_total',
    help: 'Grounded news queries answered from the Postgres cache',
    registers: [registry],
  });

  return {
    registry,
    investigations,
    duration,
    llmTokens,
    llmCostUsd,
    newsCredits,
    newsCacheHits,
  };
}
