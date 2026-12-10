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
  -> supervisor                  (deterministic route + revision-0 plan persisted)
  -> anomaly_investigator
       -> short_circuit           (anomaly "not significant", high confidence)
       -> market_analyst? historical_analogue? news_intelligence?   (parallel)
  -> collect_findings            (explicit join)
  -> supervisor_review           (at most one re-check)
       -> recheck?                (conflicting agent receives the finding)
       -> handoff?                (one accepted peer delegation, depth <= 2)
  -> risk_assessor
  -> reporter
  -> persist, publish, notify
  -> END
```

The short-circuit path is `anomaly_investigator -> short_circuit -> risk_assessor ->
reporter`. A short circuit writes plan revision 1 before risk runs, so the
stored plan shows that market, analogue and news were deliberately skipped.

A depth-3 handoff request is stored with `status: 'rejected'` and never runs its
target; execution stays capped at depth 2.

## 3. Agents and tools

| Agent | Purpose | Tools |
|---|---|---|
| Supervisor | Route selection and one re-check | `get_alert_context`, `get_detector_snapshot`, `get_threshold_config` |
| Anomaly Investigator | Regime break or noise? | `get_vol_stats`, `get_baseline_distribution`, `get_recent_alerts` |
| Market Analyst | Price, volume, cross-asset context | `get_returns_multi_horizon`, `get_volume_surge`, `get_cross_asset_correlation` |
| Historical Analogue | Comparable past episodes | `find_similar_episodes`, `recall_past_investigations` |
| News Intelligence | Catalysts around the alert time | `grounded_news_search(asset, as_of, window)` |
| Risk Assessor | Deterministic severity | `risk_score(z, volume_ratio, peer_count, analogue_severity)`, `get_threshold_config` |
| Reporter | Structured report | none |
| Verifier | Grounding and citation check | none |

### 3.1 Tool catalogue

Every tool is a zod-typed, read-only function of the alert. Tools never read the
wall clock: the alert timestamp is "now" for windows, correlations and news. The
executor in `packages/agents-core/src/tools/types.ts` validates the input,
enforces `agents.tools.timeoutMs`, validates the output, and records a stable
`outputHash` for the trace. A failure returns `ok: false` with the message, so a
node can degrade instead of discarding the investigation.

| Tool | Input | Returns |
|---|---|---|
| `get_alert_context` | `alertId?` | Stored alert, detector reason, episode state |
| `get_detector_snapshot` | `symbol?`, `at?` | Latest volatility row at or before the alert: every horizon, EWMA, Parkinson, volume ratio, baseline, z, percentile, tier, warm-up and gap state |
| `get_vol_stats` | `symbol?`, `windowMinutes?` | Mean, std, min, max, p50/p90/p95/p99 and the current row for the trailing window |
| `get_baseline_distribution` | `symbol?` | The non-overlapping 15-minute baseline samples the detector used |
| `get_recent_alerts` | `symbol?`, `days?`, `limit?` | Recent alerts and closed episodes with duration, peak z and alert count |
| `get_returns_multi_horizon` | `symbol?`, `horizons?` | Price return over 5m/15m/1h/4h/24h from stored candles; a missing close stays `null` |
| `get_volume_surge` | `symbol?`, `windowMinutes?` | Current quote volume, trailing mean, ratio and percentile |
| `get_cross_asset_correlation` | `symbol?`, `windowMinutes?`, `bucketMinutes?` | Correlated peer returns and which peers are elevated |
| `find_similar_episodes` | `symbol?`, `limit?` | Nearest closed episodes by z/vol/volume/systemic-peer state (the count of simultaneously elevated peers, assumption A28) plus descriptive 1h/4h/24h forward returns |
| `recall_past_investigations` | `symbol?`, `regime?`, `windowHours?`, `limit?` | Already-persisted investigations whose start, persist time **and** episode close precede the alert, with risk level, headline, executive summary and the episode's later outcome (max tier, duration, escalated or subsided) |
| `grounded_news_search` | `asset?`, `asOf?`, `windowHours?` | Dated results inside the window from the configured provider, each marked `untrusted`; `available: false` when no provider is configured |
| `risk_score` | `z`, `volumeRatio`, `peerCount`, `analogueSeverity?` | Deterministic 0..100 score, band, components and weights |
| `get_threshold_config` | `proposalLimit?` | Active detector config version and recent proposals |

The specification lists eleven tools. `get_threshold_config` is the twelfth: a
threshold proposal must name the active config version it would replace, and no
other tool exposes it (assumption A14). `recall_past_investigations` is the
thirteenth, added because the Supervisor and Historical Analogue need prior
reports as evidence, not only prior price episodes (assumption A16).

Every database-backed tool also filters in code, not only in SQL, so a row
timestamped after the alert can never reach the output even if a query is
changed. `risk_score` performs no database read at all.

`find_similar_episodes` computes the elevated-peer count of the candidate
episodes in one grouped pass over the elevated rows in range, not with a
correlated subquery per episode. The partial index
`volatility_elevated_ts_idx (ts, symbol) WHERE tier <> 'Normal'` (migration
`0012`) keeps that pass small; without it the query exceeds the tool timeout on
the 2020-2022 archive.

Tool connections use the SELECT-only role (`DATABASE_READONLY_URL`, created by
`npm run db:readonly-role`). `createToolDatabase` additionally starts every
session with `default_transaction_read_only=on` and a Postgres
`statement_timeout` shorter than the executor timeout, and `verify()` refuses a
pool that is writable or a superuser (assumption A17).

`grounded_news_search` is opt-in (`agents.news.provider: none` by default). With
no provider or key it returns `available: false` and a reason; it never invents a
catalyst. When enabled it queries the configured provider as of the alert
timestamp, drops results that are undated, outside the window, after the alert,
or carry a non-HTTP URL, and returns only the provider's own metadata as
sources.

### 3.2 News providers

`grounded_news_search` is a provider interface; the model only sees the
`provider` field in the result.

| Provider | Used when | Behaviour |
|---|---|---|
| `TavilyProvider` | live alerts | `topic: news`, `search_depth: basic`, day-resolution `start_date`/`end_date`, `filter_by_published_date` and `include_published_date`; one credit per call |
| `NewsCassetteProvider` | every replay run, and explicitly with `NEWS_PROVIDER=cassette` | reads frozen snapshots from `agents.news.cassetteDir` (`eval/news-cassettes`); deterministic and free |
| no provider | `NEWS_PROVIDER=none` or a missing Tavily key | `available: false`, reason `no grounded news provider is configured` |

There is no GDELT runtime provider. GDELT was considered as a free secondary
source but is not wired into the service; the cassette path is the reproducible
source for replay.

The tool applies the same rules to every provider:

- the window is `[alert.ts - windowHours, alert.ts]`, filtered in code;
- in replay mode a publication date with day resolution is dropped when it
  equals the alert day, unless the provider supplied a time before `alert.ts`;
- titles and snippets are stripped of markup and control characters and capped;
- the asset ticker or name must appear in the title or snippet;
- duplicate canonical URLs and near-identical titles are removed;
- results are cached in Postgres by provider, normalised query and exact window
  (`agents.news.cacheTtlSeconds` for live, no expiry for cassettes);
- Tavily calls reserve one credit from an atomic daily ledger capped by
  `agents.news.dailyCreditCap`; a refusal returns `available: false` with reason
  `daily news credit cap reached`;
- the caller may share one counter per investigation through
  `agents.news.maxCallsPerInvestigation`; once it is spent the tool returns
  `available: false` with reason `per-investigation news call cap reached`;
- an empty answer is valid: the tool returns `available: true`, no results and a
  reason, so the report can say "no news evidence found".

The cassette catalogue lives in `eval/news-cassettes/events.json` and covers the
labelled event windows with an event-specific query. `npm run news:cassettes`
refreshes it with Tavily, applies the same relevance, URL and duplicate filters
before writing, and stores an empty cassette with `count: 0` and a recorded
reason when the provider returns nothing or no result passes the filters.

## 4. Routing policy

Computed in code as a pure, testable policy, then persisted as the Supervisor's
plan. The stored `Route` distinguishes `mandatory`, `selected` and
`llmAdditions`. The policy route is the floor and is computed before the model
runs; the Supervisor model may add a specialist (`llmAdditions`) but can never
remove one. A failed Supervisor call records `supervisor_degraded` and keeps the
policy route.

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

### 5.1 Plans, traces and checkpoints

The Supervisor writes a zod-validated `AgentPlan` to `agent_plans` **before** the
first specialist runs (revision 0, `selectedBy: 'policy'`). When the Supervisor
model adds a specialist the same revision records `selectedBy: 'supervisor'` and
the addition in `llmAdditions`. A short circuit writes the single permitted
revision 1 (`selectedBy: 'revision'`). The Supervisor, Risk Assessor and Reporter
are model-backed nodes with their own traces: the Supervisor can call
`get_alert_context`, `get_detector_snapshot` and `get_threshold_config`, the Risk
Assessor can call `risk_score` and `get_threshold_config`, and the Reporter has no
tools.

Each specialist node writes an `agent_traces` row built from the model's own
`generateText` steps, not only from local executor logs. For every tool call the
row stores the input, the frozen output, a stable `outputHash`, the measured
latency when the executor recorded it, and the token usage of the step that
selected the call. A provider-executed call that never reached the local executor
is still recorded. The risk and reporter nodes do the same, and the deterministic
`scoreRisk` remains the floor for a rejected model adjustment.

Specialists are joined explicitly at `collect_findings` before `risk_assessor`;
`joinedFindings` records how many findings the join saw. The graph is compiled
with a checkpointer (Postgres in the service), so a crashed run can resume on the
same `thread_id` after its last completed node instead of starting over.

## 6. Guardrails

| Guardrail | Behaviour |
|---|---|
| Schema validation | zod parse; one retry with the validation error in the prompt; then a deterministic degraded finding. A failed node never fails the run. |
| Groundedness | Every number in agent text must appear in that agent's tool outputs within `agents.guardrails.groundednessTolerance`; ungrounded text is replaced and recorded in the report's groundedness score |
| Citation check | Sources are accepted only when their URL appears in `grounded_news_search` metadata |
| Risk score | `clamp(deterministic + adjustment, 0, 100)`, `abs(adjustment) <= agents.guardrails.maxRiskAdjustment` (schema max 15), non-empty justification required |
| Budgets | Max calls, max tokens, 30 s per node, 120 s total, daily USD cap; exceeding a budget triggers degraded mode |
| Prompt injection | News snippets and findings are passed inside `<untrusted_data>` delimiters, a closing delimiter is neutralised, and tools cannot mutate state |
| No trading advice | `findTradingAdvice` in `packages/schemas` rejects buy/sell, long/short, target and stop language in agent summaries and report prose |
| Threshold proposals | Stored with rationale and evidence as `pending`. An admin decision (`POST /api/threshold-proposals/:id/approve` or `/reject`, token-protected) records only `status`, `decided_at` and `decided_by`. It does not change the running config and does not write a new config version; applying a threshold remains a manual edit of `config/default.yaml` (assumption A23) |

### 6.1 Where each guardrail runs

- `packages/agents-core/src/graph/specialists.ts` owns the single schema retry and
  keeps the provider's steps.
- `packages/agents-core/src/graph/graph.ts` runs groundedness, citation, advice
  and risk bounds after every specialist outcome. A rejected outcome becomes a
  deterministic degraded finding with an explicit flag such as
  `ungrounded_numbers:anomaly_investigator`, `citation_rejected` or
  `risk_adjustment_rejected`.
- The same file guards the model-backed Supervisor, Risk Assessor and Reporter:
  a supervisor failure or a reporter failure degrades to the deterministic
  route/draft (`supervisor_degraded`, `reporter_degraded`); reporter prose with
  trading advice or an ungrounded number is replaced by the deterministic draft
  and flagged (`reporter_trading_advice`, `reporter_ungrounded`); and a risk
  adjustment outside the bound is refused (`risk_adjustment_rejected`). A risk
  assessor that fails before it answers is flagged `risk_assessor_degraded`
  instead, so a provider outage is not reported as a guardrail rejection
  (assumption A30).
- A node's own trace status describes that node. An earlier degraded node does
  not mark the reporter's trace degraded; the investigation as a whole is still
  degraded because of the flags it carries.
- Dates, calendar years and explicit time units are not treated as numeric
  claims: `stripTemporal` removes them and a number with a time unit is also
  compared in minutes (assumption A29).
- `packages/agents-core/src/guardrails.ts` holds the pure checkers; they are
  unit-tested without a database or a model.
- The report schema in `packages/schemas` re-applies the advice rule, so a
  persisted report cannot contain trading advice even if it bypasses the graph.
- Every database tool remains a read-only query on the SELECT-only role; no
  agent tool can change system state.

## 7. Outputs

`InvestigationReport` is defined in `packages/schemas`. It includes the headline, risk breakdown, executive summary, per-agent findings, analogues, sources, monitoring actions, optional threshold proposal, route, trace, groundedness, degraded flags, usage and duration. An analogue row carries the asset it belongs to, because the Historical Analogue may compare the alerted symbol with another one (assumption A31). Reports are persisted to TimescaleDB, published to `crypto-investigations`, sent to Telegram for High risk, and shown in the dashboard.

### 7.1 Service wiring

`apps/agents` consumes the `alerts` topic, runs one graph per alert, and writes
the read model through `PostgresInvestigationStore`. Every run gets a fresh
per-investigation LLM budget and news counter; plans, traces, handoffs and usage
share the same writable service connection. The report is assembled from the
terminal graph state by `buildInvestigationReport`, which refuses to invent a
risk assessment, route or reporter draft.

Delivery order is: persist the report, publish it to the investigations topic,
then notify Telegram. A Telegram failure is logged and never invalidates a
persisted report. High and Critical reports are sent; lower bands are not.

Manual investigations are queued by the admin API in
`investigation_requests` and claimed by the service with
`FOR UPDATE SKIP LOCKED`, so two replicas cannot run the same request. The
service polls on `agents.service.manualPollMs`, records `completed`/`failed`,
and leaves the alert row untouched. A manual run uses its own investigation id
(`<alertId>:manual:<requestId>`), so its plan, trace, handoff and report rows
share one identity and never overwrite the alert-driven investigation.

`GET /healthz` reports the last alert and report ages plus manual queue
counters; `/metrics` exposes investigation status, duration, LLM tokens/cost,
news credits and cache hits.

## 8. Failure injection

P3 tests must cover: primary provider down, malformed JSON, tool timeout, empty news results and budget exhaustion. Each must end in a valid report with explicit degraded flags.
