# Agent layer design

> Status: specified in P0; implemented in P3.

## 1. Principles

1. Agents are specialists with narrow, read-only tools. The LLM chooses tools through tool binding.
2. Routing is conditional and recorded.
3. Every output is schema-validated; every claim is grounded.
4. The investigation always terminates. Budgets and a degraded mode bound failure.

## 2. Graph

```text
START
  -> supervisor
  -> parallel specialists (selected by policy)
       anomaly_investigator
       market_analyst?
       historical_analogue?
       news_intelligence?
  -> collect_findings
  -> supervisor_review (at most one re-check)
  -> risk_assessor
  -> reporter
  -> persist, publish, notify
  -> END
```

The short-circuit path is `anomaly_investigator -> risk_assessor -> brief reporter`.

## 3. Agents and tools

| Agent | Purpose | Tools |
|---|---|---|
| Supervisor | Route selection and one re-check | `get_alert_context`, `get_detector_snapshot` |
| Anomaly Investigator | Regime break or noise? | `get_vol_stats`, `get_baseline_distribution`, `get_recent_alerts` |
| Market Analyst | Price, volume, cross-asset context | `get_returns_multi_horizon`, `get_volume_surge`, `get_cross_asset_correlation` |
| Historical Analogue | Comparable past episodes | `find_similar_episodes` |
| News Intelligence | Catalysts around the alert time | `grounded_news_search(asset, as_of, window)` |
| Risk Assessor | Deterministic severity | `risk_score(z, volume_ratio, peer_count, analogue_severity)` |
| Reporter | Structured report | none |

## 4. Routing policy

Computed in code, then unioned with LLM additions. The LLM may add specialists but may not remove mandatory ones.

- Always: Anomaly Investigator, Risk Assessor, Reporter.
- Market Analyst: High tier, or Elevated with volume ratio above the configured threshold.
- Historical Analogue: whenever the archive or episode table is available.
- News Intelligence: High tier, or a statistically significant idiosyncratic move with low cross-asset correlation. Disabled when no grounded provider is configured; the report records that news was unavailable.
- Short circuit: if the Anomaly Investigator reports "not significant" with high confidence, skip market, analogue and news.
- Re-check: at most one, when the Market Analyst and Anomaly Investigator materially disagree. The disagreeing agent receives the conflicting finding as context.

## 5. State and tracing

Each finding is:

```ts
{
  agent: AgentId;
  summary: string;
  confidence: number;        // 0..1
  evidence: Evidence[];
  toolCalls: ToolCall[];
}
```

Agents may read each other's findings through shared typed state. Every node appends a trace entry with start time, duration, status, tool count, tokens and cost.

## 6. Guardrails

| Guardrail | Behaviour |
|---|---|
| Schema validation | zod parse; one retry with the validation error; then a deterministic template marked `degraded` |
| Groundedness | Every number in agent text must appear in that agent's tool outputs within tolerance; the report stores the score |
| Citation check | Sources are accepted only from the grounded search metadata |
| Risk score | `clamp(deterministic + adjustment, 0, 100)`, `abs(adjustment) <= 15`, justification required |
| Budgets | Max calls, max tokens, 30 s per node, 120 s total, daily USD cap; exceeding a budget triggers degraded mode |
| Prompt injection | External text is quoted in a delimited untrusted block; tools cannot mutate state |
| No trading advice | The report schema has no advice field and a lint rejects buy/sell language |
| Threshold proposals | Stored with rationale and evidence; applying one is an explicit admin action that writes a new config version |

## 7. Outputs

`InvestigationReport` is defined in `packages/schemas`. It includes the headline, risk breakdown, executive summary, per-agent findings, analogues, sources, monitoring actions, optional threshold proposal, route, trace, groundedness, degraded flags, usage and duration. Reports are persisted to TimescaleDB, published to `crypto-investigations`, sent to Telegram for High risk, and shown in the dashboard.

## 8. Failure injection

P3 tests must cover: primary provider down, malformed JSON, tool timeout, empty news results and budget exhaustion. Each must end in a valid report with explicit degraded flags.
