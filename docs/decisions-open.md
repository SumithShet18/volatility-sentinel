# Open decisions and locked assumptions

Rule: if a requirement is ambiguous, record the question, the assumption and the rationale here, then continue. Do not silently invent behaviour.

## Locked assumptions

### A1 — Baseline uses a 96-point non-overlapping grid

- **Date:** 2026-12-04
- **Status:** Locked
- **Question:** The specification says to sample the 24-hour baseline on a non-overlapping 15-minute grid but also specifies `baseline_points: 1440`.
- **Assumption:** A 24-hour window sampled every 15 minutes contains 96 points. `baselinePoints` is therefore 96, and `minBaselinePoints` is 24 (6 hours).
- **Rationale:** 1440 points is 24 hours of minute-sampled overlapping 15-minute windows, which understates the baseline standard deviation. The non-overlapping grid is the stated method.
- **Impact:** Detector configuration and golden tests. The specification's 1440 value is treated as a documentation error.

### A2 — Producer backfills 26 hours by default

- **Date:** 2026-12-04
- **Status:** Locked
- **Question:** The producer specification says to backfill 60 minutes, but a 24-hour baseline cannot warm up from 60 minutes.
- **Assumption:** Startup backfill defaults to 1560 minutes (26 hours), configurable, and is published to `crypto-klines-1m`. The processor emits rows with `warmingUp=true` until the baseline minimum is met.
- **Rationale:** The 60-minute figure is a minimum, not a sufficient warm-up. Kafka can carry 26 hours of 1-minute candles cheaply.

### A3 — Short-circuit still runs the Risk Assessor

- **Date:** 2026-12-04
- **Status:** Locked
- **Question:** The routing rules say Risk is always mandatory, but the short-circuit rule says to go directly to a brief report.
- **Assumption:** The short-circuit path is `Anomaly Investigator → Risk Assessor → brief Reporter`. It skips market, analogue and news, but preserves the mandatory agents.
- **Rationale:** Keeps the "always" rule true and still avoids expensive specialist calls.

### A4 — Trades are sampled at one per second

- **Date:** 2026-12-04
- **Status:** Locked
- **Question:** Publishing the full Binance trade tape would overwhelm a laptop deployment.
- **Assumption:** Trades are sampled at one message per second per symbol for the dashboard (`tradeSampleMs: 1000`). Candles are complete and drive the detector.
- **Rationale:** The detector uses closed 1-minute candles. The tick topic is for live display and pipeline diagnostics.

### A5 — Model IDs are configuration, not constants

- **Date:** 2026-12-04
- **Status:** Locked
- **Question:** Provider model names change and the v3 code contained invalid placeholders.
- **Assumption:** Model IDs live in `config/default.yaml` and can be overridden by environment variables. P3 will validate the configured model against the provider before a run and fail with a clear message.
- **Rationale:** Removes hard-coded model risk and satisfies the configuration rule.

### A6 — Telegram is optional but the delivery path is implemented

- **Date:** 2026-12-04
- **Status:** Open until P3
- **Question:** Telegram credentials were not supplied for P0.
- **Assumption:** The Telegram node is implemented and disabled when `TELEGRAM_ENABLED=false`. Reports are still persisted and shown in the dashboard.
- **Rationale:** The delivery requirement can be verified once credentials are available without blocking the rest of P3.

### A7 — Replay writes share the live Timescale tables

- **Date:** 2026-12-04
- **Status:** Locked for P1
- **Question:** The specification keys volatility rows by `(symbol, ts)` and alerts by `(alert_id, type)`, but replay must not silently overwrite live data.
- **Assumption:** Replay mode consumes `*-replay` topics with a `-replay` consumer group and writes to the same tables with `source='replay'`. A replay run must target a separate database or a cleared dataset; it is not run concurrently with live ingestion.
- **Rationale:** Keeps the specified primary keys and lets the identical sink code path be exercised without inventing a parallel schema. The source column preserves provenance for inspection.

### A8 — Historical pages read persisted candles, not exchange APIs

- **Date:** 2026-12-05
- **Status:** Locked for P2
- **Question:** The specification requires historical explorer, event study, compare, heatmap and drawdown views, but P1 only persisted detector rows and alerts. Fetching exchange history from the browser would bypass the Kafka path and could not be shown to match stored state.
- **Assumption:** The sink persists closed 1-minute candles from `crypto-klines-1m` with `source='live'|'replay'`. A separate CSV importer loads the public Binance Vision archive with `source='archive'`. All historical pages query `GET /api/candles` for those stored rows. Display-side realized volatility is computed in the browser from stored candles and labelled as an explorer estimate, never as detector output.
- **Rationale:** One read model serves live and archived data, keeps provenance visible, and lets the UI show honest empty states instead of synthetic series.
- **Impact:** Migration `0004_read_models.sql`; sink candle consumer and importer; API `/api/candles`; historical pages.

### A9 — Admin actions that need P3/P4 return 501

- **Date:** 2026-12-05
- **Status:** Locked for P2; manual investigation implemented in P3.7
- **Question:** The API scope mentions manual investigations, threshold approval and replay control, but the agents service and evaluation runner do not exist until P3/P4.
- **Assumption:** The bearer-token routes exist and validate input. Threshold proposal approve/reject records the decision and reviewer in `threshold_proposals`; it does not rewrite `config/default.yaml`. Manual investigation creation and replay control return HTTP 501 with a message naming the phase that will implement them.
- **Rationale:** Returning an honest not-implemented response is preferable to simulating work or silently accepting a request the system cannot complete.
- **Impact:** `/api/admin/*` routes and the Agents/Pipeline pages.
- **Update (P3.7):** Manual investigation creation is implemented. `POST /api/admin/investigations` validates that the alert exists, inserts a `queued` row in `investigation_requests` and returns `202` with the request id. The agents service claims the row with `FOR UPDATE SKIP LOCKED` and runs the investigation; the API never runs it itself. Replay control still returns 501 until P4.

### A10 — The original demo mode is removed, not hidden

- **Date:** 2026-12-05
- **Status:** Locked for P2
- **Question:** The original dashboard mixed Binance/Firebase/demo data and claimed Kafka and DuckDB connectivity that the new backend does not provide.
- **Assumption:** The rebuilt dashboard contains no demo data source. Every panel either renders API rows or an explicit empty/error state. Claims about broker state, consumer lag, storage and agent output come only from `/api/pipeline`, `/api/config` and stored reports. If a future demo mode is added, it must be visibly labelled "synthetic" and kept out of production paths.
- **Rationale:** Satisfies the P2 acceptance criterion that the UI make no unbacked claims.
- **Impact:** `apps/web` data layer, Pipeline page and Methodology page.

### A11 — Archive replay reads Postgres, with a pinned file manifest

- **Date:** 2026-12-06
- **Status:** Locked for P3
- **Question:** Section 8 asks for Parquet under `data/` and a pinned manifest, while the existing replay path reads `candles` from TimescaleDB.
- **Assumption:** The CSV importer keeps TimescaleDB as the canonical replay store for P3, importing monthly Binance Vision files for 2020-01-01 through 2022-12-31 (SOL starts at its 2020-08 listing). Each imported file's SHA-256, byte size, row count and full-file range are pinned in `archive_files` and committed at `infra/archive/binance-1m-2020-2022.manifest.json`. Parquet export/loading is deferred to P4, where the evaluation runner can derive it from the same pinned files; no synthetic rows or forward-filling are introduced.
- **Rationale:** One store already serves live replay and historical pages, and hash pinning proves provenance without committing hundreds of megabytes. Gaps remain gaps because only CSV rows are inserted.
- **Impact:** Migration `0006_archive_manifest.sql`; `apps/sink/src/import-candles.ts`; `infra/archive/`.

### A12 - LLM pricing is configuration and every call reserves its worst case

- **Date:** 2026-12-07
- **Status:** Locked for P3
- **Question:** Section 7 requires per-node timeouts, token and cost accounting and a daily cost cap, but provider prices and output limits change independently of the code.
- **Assumption:** `agents.pricing.<provider>.{inputPerMillionUsd,outputPerMillionUsd}` and `agents.budgets.{maxOutputTokens,maxCostPerCallUsd}` live in `config/default.yaml`. Before each LLM call the runner reserves `maxCostPerCallUsd` in `daily_llm_cost` with a single conditional upsert; a failed or aborted call releases it, a successful call settles to the measured cost in the same statement that inserts `llm_usage`. The reservation is the worst case for one call, so a partial failure can only over-reserve, never overspend. Measured cost is rounded to 8 decimals to match `numeric(14,8)`.
- **Rationale:** Prices and limits are operator concerns; keeping them out of code satisfies the "no hard-coded thresholds" rule and lets the project key's available model be changed without a rebuild.
- **Impact:** `packages/config`; `packages/agents-core/src/usage.ts`; `packages/agents-core/src/provider.ts`; migration `0005_agent_layer.sql`.

### A13 - A missing API key is a first-class "no provider" state

- **Date:** 2026-12-07
- **Status:** Locked for P3
- **Question:** The spec asks for a degraded, no-LLM report but does not say how the provider layer behaves when keys are absent.
- **Assumption:** `createProviderAdapters` only builds adapters for providers with a configured key. `AgentRunner` then fails with `AllProvidersFailedError` naming every attempt. `AgentRunner` never fabricates output; the graph layer (P3.5) owns the deterministic degraded report that turns this error into a valid, flagged report.
- **Rationale:** Keeping "no model available" distinct from "model returned bad output" lets the graph apply the right fallback and flag without hiding configuration errors.
- **Impact:** `packages/agents-core/src/provider.ts`; P3.5 fallback path; `docs/agents.md`.

### A14 - The tool set has twelve tools, not eleven

- **Date:** 2026-12-07
- **Status:** Locked for P3
- **Question:** Section 7.2 lists eleven deterministic tools, but a threshold proposal must name the active detector configuration version it would replace, and none of the listed tools exposes that version.
- **Assumption:** `get_threshold_config` is added as the twelfth read-only tool. It returns the active `detector_configs` row and the most recent `threshold_proposals` rows. It is bound to the Risk Assessor and the Supervisor.
- **Rationale:** Without the active version the proposal cannot be applied safely, and reading it from a specialist tool keeps the LLM from inventing a version string. Section 7.2 binds it to the Supervisor as well, so the route decision can consider the live thresholds.
- **Impact:** `packages/agents-core/src/tools/thresholds.ts`; `docs/agents.md`; P3.6 threshold approval API.

### A15 - Tools are anchored to the alert timestamp

- **Date:** 2026-12-07
- **Status:** Locked for P3
- **Question:** Replaying an archived alert must not read today's data, but the spec does not state how tools pick "now".
- **Assumption:** Every tool treats `alert.ts` as the current instant. Windows end there, correlations align to it, and `grounded_news_search` sends that date to the provider. `get_detector_snapshot` accepts an explicit `at` for a follow-up read, and the news tool echoes a requested `asOf` as `requestedAsOf` without moving the anchor; the graph never passes a wall-clock value.
- **Rationale:** Deterministic replay is a project requirement; anchoring every read to the alert makes a re-run reproducible.
- **Impact:** `packages/agents-core/src/tools/*`; P3.7 replay tests.

### A16 - Prior investigations are a tool, not a free-text memory

- **Date:** 2026-12-08
- **Status:** Locked for P3
- **Question:** Section 7 asks agents to recall past investigations, but the original tool list only offered prior price episodes.
- **Assumption:** `recall_past_investigations` is added as the thirteenth read-only tool. It takes `symbol`, an optional `regime` (the trigger tier) and an optional `windowHours`, and returns prior investigations whose `created_at` and `inserted_at` are both strictly before `alert.ts` **and** whose episode closed before `alert.ts`, with risk level, headline, stored executive summary and the episode's later outcome (`maxTier`, `durationMinutes`, `escalated`, `subsided`). An investigation that started, was persisted or closed after the alert is never visible, so a replay cannot read its own future.
- **Rationale:** Prior reports are higher-level evidence than raw episodes, and returning the outcome lets the Historical Analogue say what actually happened after the prior investigation, not only what was written at the time. Keeping the filter in the tool protects the lookahead guarantee.
- **Impact:** `packages/agents-core/src/tools/recall.ts`; `docs/agents.md`; `packages/config` (`agents.tools.defaults.recallWindowHours`).

### A17 - Tool database connections are SELECT-only and bounded

- **Date:** 2026-12-08
- **Status:** Locked for P3
- **Question:** Section 7.3 requires read-only tools, but a connection string alone does not prevent a write or an unbounded query.
- **Assumption:** Agent tools connect through a dedicated `volsentry_readonly` role created by `npm run db:readonly-role` with `default_transaction_read_only=on` and `SELECT`-only grants. `createToolDatabase` also sets `statement_timeout` (and an idle-in-transaction timeout) shorter than `agents.tools.timeoutMs`, and `verify()` refuses a pool that is writable or a superuser. The application keeps its own writable connection; the tool pool never shares it.
- **Rationale:** Three independent layers (grants, session flag, startup check) mean a single mistake cannot turn a tool into a writer, and a slow query is cancelled by Postgres before the executor's own timeout.
- **Impact:** `infra/db/migrations/0007_readonly_role.sql`; `apps/sink/src/readonly-role.ts`; `packages/agents-core/src/tools/db.ts`; `packages/config` (`database.readOnlyUrl`, `agents.tools.statementTimeoutMs`).

### A18 - Tool traces come from the model's steps, not the executor log

- **Date:** 2026-12-08
- **Status:** Locked for P3
- **Question:** Section 7.4 asks for tool calls, inputs, outputs, hashes, latency and tokens, but the executor only sees tools it actually ran.
- **Assumption:** `agent_traces.tool_calls` is built from the model's own `generateText` step results (`provider.ts` exposes `steps`). The executor log supplies the measured latency and hash when a local execution exists; a call with no executor row still gets a row with its output and a hash computed from that output. Token fields are the usage of the step that selected the call.
- **Rationale:** A provider-executed tool must not disappear from the audit trail, and the model's step order is the authoritative record of what it chose.
- **Impact:** `packages/agents-core/src/provider.ts`; `traces.ts`; `graph/graph.ts`; `agent_traces`.

### A19 - A depth-3 handoff is refused but recorded

- **Date:** 2026-12-08
- **Status:** Locked for P3
- **Question:** Section 7.4 bounds handoff depth, but the evidence of a refused request is useful and the storage constraint previously forbade storing it.
- **Assumption:** `handoffSchema` and the `handoffs` table accept depth 1..3. Execution still refuses anything above 2: the graph writes the request with `status: 'rejected'` and a reason naming the cap, then continues without running the target. Depth 1..2 handoffs are recorded as `completed` after the target runs.
- **Rationale:** Silently dropping a refused handoff hides a model failure; storing it keeps the audit complete without allowing unbounded delegation.
- **Impact:** `packages/schemas/src/agent.ts`; `infra/db/migrations/0008_handoff_depth.sql`; `graph/graph.ts`.

### A20 - Groundedness tolerance is relative; a failed node degrades

- **Date:** 2026-12-08
- **Status:** Locked for P3
- **Question:** Section 7.5 says numbers must appear "within tolerance" but gives no unit, and says an ungrounded node fails.
- **Assumption:** `agents.guardrails.groundednessTolerance` is a relative fraction (default 0.01 = 1%). Percentages are also compared as fractions, and date-like strings are ignored. A failed groundedness, citation or advice check does not abort the graph: it replaces that node's finding with a deterministic degraded finding and records an explicit flag, preserving the requirement that one bad response never fails the investigation.
- **Rationale:** A relative tolerance survives differences in scale between z-scores, ratios and percentages, and a degraded report is more useful than a lost alert.
- **Impact:** `packages/agents-core/src/guardrails.ts`; `graph/graph.ts`; `packages/config`.

### A21 - Replay always uses committed cassettes; no GDELT runtime

- **Date:** 2026-12-08
- **Status:** Locked for P3
- **Question:** Section 7.8 lists Tavily, GDELT and cassettes. Which provider answers in replay, and how are empty cassettes represented?
- **Assumption:** `NewsProvider` has two runtime implementations, `TavilyProvider` (live primary) and `NewsCassetteProvider` (replay and evaluation). There is no GDELT runtime provider. Any configured provider (`tavily` or `cassette`) selects the cassette in replay mode, so evaluation is deterministic and free; `none` still means no news. The cassette fetch script queries Tavily over the labelled event window with a two-day lead-in, and stores an empty cassette with `count: 0` and a reason when Tavily returns nothing or no key is available.
- **Rationale:** A single provider interface keeps the tool and guardrails provider-agnostic, and committing empty cassettes makes the absence of evidence explicit rather than silently skipping the event.
- **Impact:** `packages/agents-core/src/news/`; `eval/news-cassettes/`; `eval/scripts/fetch-news-cassettes.ts`; `packages/config` (`agents.news`).

### A22 - A manual investigation gets its own investigation id

- **Date:** 2026-12-09
- **Status:** Locked for P3
- **Question:** The alert id identifies the episode, so an alert-driven investigation uses it as the investigation id. A manual request for the same alert would then collide with the stored report, the stored plan and the checkpoint thread.
- **Assumption:** An alert-driven run keeps the alert id, so an at-least-once redelivery maps to the same investigation rows. A manual run uses `<alertId>:manual:<requestId>`, and the plan, trace, handoff and report rows all carry that id. The report's `alertId` still points at the stored alert, so the API can group both investigations under the same episode.
- **Rationale:** A manual re-investigation must be able to produce a second, distinct report without overwriting the original, and the rows of one investigation must agree on the id so the detail view shows its own trace.
- **Impact:** `packages/agents-core/src/graph/{state,graph,routing}.ts`; `apps/agents/src/runner.ts`; `packages/agents-core/src/persistence.ts`.

### A23 - An approved threshold proposal is advisory until a human edits config

- **Date:** 2026-12-10
- **Status:** Locked for P3
- **Question:** Section 7.5 describes an interrupt for threshold proposals, but the admin approve route had to either apply the proposal or only record the decision.
- **Assumption:** `POST /api/threshold-proposals/:id/approve` and `/reject` only set `status`, `decided_at` and `decided_by` (token-protected, pending-only). They never change the running detector and never write a new config version. Applying a proposal stays a manual edit of `config/default.yaml`, and the proposal's `baseConfigVersion` names the version it was written against.
- **Rationale:** A live config write needs a versioned store, a reload path and a rollback story; inventing one would be an unverified capability. Recording the decision keeps the audit trail and the UI honest.
- **Impact:** `apps/api/src/queries.ts` (`decideProposal`); `apps/api/src/app.ts`; `docs/AGENTS.md` §6; P5 backlog item 3.

### A24 - Archive rows are sparse: every minute inside an episode, 15-minute grid outside

- **Date:** 2026-12-10
- **Status:** Locked for P3
- **Question:** Storing every detected row for 2020-2022 means about 1.05 million rows per symbol, but the analogue tool only needs the episode starts and the surrounding distribution.
- **Assumption:** The offline index stores a `volatility` row for every minute that falls inside a detected episode and for one row per 15-minute baseline grid step outside it, all with `source = 'archive'`. Episodes and their open/escalate/close alerts are stored for every episode. The density keeps the analogue features and forward fills available while cutting the stored rows by roughly an order of magnitude.
- **Rationale:** The detector still runs every minute, so the episode boundaries and baseline are exact; only persistence is thinned, and a denser rebuild can overwrite the rows.
- **Impact:** `apps/sink/src/analogue-index.ts` (`shouldStoreVolatilityRow`); `apps/sink/src/build-analogue-index.ts`; `volatility`/`episodes`/`alerts` with `source='archive'`.

### A25 - Live Tavily fails closed without both a cache and a credit ledger

- **Date:** 2026-12-10
- **Status:** Locked for P3
- **Question:** P3.6 says live Tavily must fail closed if it has no cache and ledger, but a tool could still call the provider and then lose the credit accounting.
- **Assumption:** With the live Tavily provider selected, `grounded_news_search` returns `available: false` without calling the provider unless it was given **both** the Postgres cache and the credit ledger. The guard runs before the provider and before the per-investigation budget. Concurrent identical live searches share one `SingleFlight` call and one credit; only the leader reports the spend.
- **Rationale:** A provider call that cannot be cached or billed can exceed the daily cap and cannot be reproduced, so refusing it is safer than a best-effort call. Single-flight keeps a parallel-specialist burst from multiplying cost.
- **Impact:** `packages/agents-core/src/tools/news.ts`; `packages/agents-core/src/news/single-flight.ts`; `docs/limitations.md`; `packages/config` (`agents.news.cacheTtlSeconds`, `agents.news.dailyCreditCap`).

### A26 - `archive` is a third source value; replay is the only special case

- **Date:** 2026-12-10
- **Status:** Locked for P3
- **Question:** The archive index needs to live in the same `volatility`, `episodes` and `alerts` tables as live and replay rows without pretending to be either.
- **Assumption:** `source` accepts `'live' | 'replay' | 'archive'`. Only two code sites branch on source (`apps/agents/src/runner.ts` for the news provider and `packages/agents-core/src/tools/news.ts` for the replay date rule), and both treat anything other than `'replay'` as live. Archive rows never overwrite a live row: the upsert only updates a row whose stored `source` is `'archive'`.
- **Rationale:** Reusing the tables lets `find_similar_episodes` and `recall_past_investigations` read one schema, while `source` keeps the provenance visible in the UI and the queries. Because the archive range ends in 2022 and live rows start in 2026, their `(symbol, ts)` keys cannot collide in practice.
- **Impact:** `infra/db/migrations/0010_archive_source.sql`; `packages/schemas/src/common.ts`; `apps/sink/src/build-analogue-index.ts`.

### A27 - The archive index is an operator-run batch, not part of the live pipeline

- **Date:** 2026-12-10
- **Status:** Locked for P3
- **Question:** Should rebuilding the analogue index be a background service or a command a person runs?
- **Assumption:** `npm run archive:index` is the only writer of `source='archive'` volatility, episodes and alerts. It streams `source='archive'` candles from Postgres in keyset batches, runs the same `DetectorEngine` and `config.detector` the live processor uses, and upserts in batches. It is idempotent for a fixed range and config version, so a rerun repairs a partial build rather than duplicating it.
- **Rationale:** A batch command keeps the live processor untouched, makes a rebuild reproducible from the pinned candles, and avoids a second long-running consumer that could drift from the detector.
- **Impact:** `apps/sink/src/build-analogue-index.ts`; `package.json` (`archive:index`); `infra/db/migrations/0010_archive_source.sql`.

### A28 - The analogue "correlation state" is the count of simultaneously elevated peers

- **Date:** 2026-12-10
- **Status:** Locked for P3
- **Question:** Section 7.2 says `find_similar_episodes` matches on "correlation state", but a full pairwise return correlation for every historical episode would require a second heavy time-series query per candidate.
- **Assumption:** The correlation state is the number of peers whose volatility tier is not `Normal` in the same minute as the candidate episode start (and as the anchor). It is the same "elevated peers" measure `get_cross_asset_correlation` exposes, so the analogue distance and the market analyst's cross-asset finding agree. The distance weights z, volatility level, volume ratio and this count equally in the way described in the tool.
- **Rationale:** The count is already indexed by `(symbol, ts)`, is deterministic at the alert timestamp, and captures whether the episode was systemic rather than idiosyncratic, which is the property the analogue comparison needs. It is labelled "peer state" in the tool output to avoid claiming a Pearson correlation that was not computed.
- **Impact:** `packages/agents-core/src/tools/analogues.ts`; `docs/agents.md`; P5 backlog if a true pairwise correlation is wanted.

### A29 - Dates, calendar years and time units are temporal, not numeric claims

- **Date:** 2026-12-10
- **Status:** Locked for P3
- **Question:** Groundedness compares every number in agent text with the numbers in that agent's tool output. A date ("December 30, 2022") and a duration ("24h") are not market claims, but a naive check treated both as unsupported numbers and replaced good findings with the degraded fallback.
- **Assumption:** `stripTemporal` removes ISO timestamps, named dates ("30 December 2022", "December 30, 2022"), month-year pairs and standalone calendar years in the range 1900-2099 before numbers are extracted. A number followed by a time unit is also compared in minutes, so "24h" matches 1440 and "90m" matches 90. A bare number with no unit is never converted, so a price, a z-score or a percentile is still checked as written.
- **Rationale:** The archive rows and the news snippets are full of dates, and a finding that cites the alert day or the 24-hour window is describing evidence, not inventing a number. Converting only explicit time units keeps the check strict where it matters: a claim that changes a value is still rejected.
- **Impact:** `packages/agents-core/src/guardrails.ts`; `packages/agents-core/test/guardrails.test.ts`.

### A30 - Model prose in the risk and reporter nodes is grounded too

- **Date:** 2026-12-10
- **Status:** Locked for P3
- **Question:** The guardrail table says every number in agent text must appear in that agent's tool output, but only the specialist summaries and the reporter's prose were checked. A live run showed the risk assessor writing "the deterministic score of 60" while `risk_score` had returned 50.
- **Assumption:** The risk assessor's written justification is checked against the numbers its own tools returned, plus the deterministic score, the adjustment, the configured bound and the 0..100 scale. An ungrounded justification is refused like an out-of-range adjustment (`risk_adjustment_rejected`) and the deterministic score and justification are kept. The reporter's prose is checked against the accepted findings, the analogues and the risk scale, as before.
- **Rationale:** The justification is shown to the operator as the reason for the score. A number that no tool produced is exactly the failure the groundedness guardrail exists to stop, and the deterministic justification is always available as the truthful fallback.
- **Impact:** `packages/agents-core/src/graph/graph.ts`; `packages/agents-core/test/graph/graph.test.ts`.

### A31 - An analogue row names the asset it belongs to

- **Date:** 2026-12-10
- **Status:** Locked for P3
- **Question:** `find_similar_episodes` takes an optional `symbol`, and the model may compare the alerted asset with another one. The report's analogue rows had no symbol field, so a cross-asset analogue was indistinguishable from one of the alert's own.
- **Assumption:** The report's analogue schema carries an optional `symbol`, filled from the tool output the row came from, and the Agent page shows it. The instruction tells the Historical Analogue to start from the alerted symbol and to look at another asset only when the cross-asset context is the point of the comparison.
- **Rationale:** The episode id already contains the symbol, but the field makes the comparison explicit in the stored report and keeps the report honest when the model widens the search.
- **Impact:** `packages/schemas/src/investigation.ts`; `packages/agents-core/src/graph/graph.ts`; `apps/web/src/pages/AgentsPage.tsx`.

### A32 - The web app stays on React 18

- **Date:** 2026-12-10
- **Status:** Locked for W0
- **Question:** The redesign plan allows React 19 "only if it causes zero code churn", otherwise React 18 stays. The current web app is on React 18.
- **Assumption:** The web app stays on React 18.3.1. `react-router` 7.18.7 and `@tanstack/react-query` 5.108.7 both support React 18, so no upgrade is needed for the redesign.
- **Rationale:** React 19 would touch the render tree, the Radix primitives and the test setup for no user-visible gain. The plan explicitly prefers zero churn over the newest major version.
- **Impact:** `apps/web/package.json`.

### A33 - The shadcn-style primitives are copied into the repository, not installed as a kit

- **Date:** 2026-12-10
- **Status:** Locked for W0
- **Question:** The plan asks for "shadcn-style Radix primitives copied into the repo". Copying them needs extra runtime packages, and the plan says to ask before adding unnamed dependencies.
- **Assumption:** The web app depends on the six Radix packages named in the plan (`react-dialog`, `react-tabs`, `react-tooltip`, `react-popover`, `react-sheet` via `react-dialog`, `react-accordion`), plus `react-slot`, `class-variance-authority`, `tailwind-merge` and `clsx` - the exact dependency set of the shadcn/ui primitives being copied. The component source lives in `apps/web/src/components/ui/`.
- **Rationale:** These are the packages the plan names; nothing is added beyond them. The primitives are local files, so they can be edited to match the design tokens instead of being overridden.
- **Impact:** `apps/web/package.json`; `apps/web/src/components/ui/`.

### A34 - `llm.mode` is derived from configuration, never stored

- **Date:** 2026-12-10
- **Status:** Locked for W0
- **Question:** The plan requires an AI-mode badge "backed by `/api/config`", but the mode is not a stored field anywhere.
- **Assumption:** `GET /api/config` returns `llm.mode` derived from the running configuration: `replay` is true -> `recorded`; otherwise a configured provider key is present -> `live` plus `llm.model`; otherwise `stub`. The mode is never persisted and never inferred by the browser.
- **Rationale:** The badge must not be able to claim "live" when the agents service would fall back to its deterministic path. Deriving it from the same configuration the agents service reads keeps the two in agreement.
- **Impact:** `apps/api/src/app.ts`; `packages/config/src/index.ts`.

### A35 - `/api/config` is the single public source for thresholds, weights and version

- **Date:** 2026-12-10
- **Status:** Locked for W0
- **Question:** The plan forbids hard-coded thresholds, model ids and URLs in the web app, and asks for the detector thresholds on the market chart.
- **Assumption:** `/api/config` also returns `app.{version,commit,repositoryUrl}`, `risk.weights`, `risk.bands` and the detector thresholds it already returned. The web app reads them from that response and renders no literal threshold, model id or URL.
- **Rationale:** One endpoint keeps the web app and the running services in agreement, and it removes the only remaining hard-coded numbers from the market chart.
- **Impact:** `apps/api/src/app.ts`; `packages/schemas/src/api.ts`; `apps/web/src/lib/queries.ts`.

### A36 - `GET /api/limitations` reads the committed limitations file

- **Date:** 2026-12-10
- **Status:** Locked for W0
- **Question:** The plan requires a limitations section on the "How it works" and "Evidence" pages, but the limitations live in `docs/limitations.md`.
- **Assumption:** The API reads `docs/limitations.md` at runtime and returns it as a structured list of sections. The web app renders that response and keeps no copy of the text.
- **Rationale:** A second copy of the limitations in the UI would drift from the document that the operators read, and the file is the honest place for what the system cannot do.
- **Impact:** `apps/api/src/limitations.ts`; `apps/api/src/app.ts`.

### A37 - The agents service is part of the health list

- **Date:** 2026-12-10
- **Status:** Locked for W0
- **Question:** The plan says the agents service must be shown in the system status.
- **Assumption:** `serviceHealthUrls` includes the agents service, using `config.services.agentsPort`. The pipeline page reports it with the same status words as the other services.
- **Rationale:** The agents service only runs on demand, so an empty consumer group is normal; the health entry reports reachability, not activity.
- **Impact:** `apps/api/src/pipeline.ts`; `apps/api/test/pipeline.test.ts`.

### A38 - The investigation list carries the agent count and the degraded marker

- **Date:** 2026-12-10
- **Status:** Locked for W0
- **Question:** The plan asks the investigations list to show how many agents ran and to mark a degraded investigation, but the stored summary did not expose either.
- **Assumption:** `investigationSummarySchema` gains `source`, `agentCount` and `degraded`. The API derives `agentCount` from `jsonb_array_length(report->'findings')` and `degraded` from a non-empty `report->'degradedFlags'`. Both are read from the stored report, so nothing is computed in the browser.
- **Rationale:** The browser never computes detector outputs, and the list needs those two facts to render the row. Deriving them in the query keeps the single source of truth in the stored report.
- **Impact:** `apps/api/src/queries.ts`; `packages/schemas/src/api.ts`.

### A39 - The running-investigations endpoint is optional while the event store is absent

- **Date:** 2026-12-10
- **Status:** Locked for W0; superseded when W4 stores the events
- **Question:** The plan wants running investigations listed first, but that needs the `investigation_events` table from W4.
- **Assumption:** The web app calls `GET /api/investigations/running` and treats a `404` as "nothing is running". Until W4 stores the events, the endpoint does not exist and the section stays empty. No placeholder rows are ever shown.
- **Rationale:** A fake "running" row would be exactly the fabricated data the plan forbids.
- **Impact:** `apps/web/src/lib/queries.ts`; `apps/web/src/pages/InvestigationsPage.tsx`; W4.

### A40 - The web bundle is split by library, not by a catch-all vendor chunk

- **Date:** 2026-12-10
- **Status:** Locked for W0
- **Question:** Route-level splitting alone left a 517 kB main chunk, above Vite's 500 kB warning.
- **Assumption:** `manualChunks` names the schema, Radix, query, icon, React and chart libraries and returns `undefined` for everything else. A catch-all "vendor" chunk was rejected: it created a circular chunk graph and was still over the warning limit.
- **Rationale:** The named chunks are the stable boundaries; the charting library is the largest single dependency and deserves its own file. Anything unlisted is left to Rollup so the chunk graph stays acyclic.
- **Impact:** `apps/web/vite.config.ts`.

### A41 - The progress feed is stored in Postgres and published to Kafka

- **Date:** 2026-12-11
- **Status:** Locked for W4
- **Question:** The plan asks for a live Case File timeline over SSE, but the agents service writes to Postgres and publishes to Kafka while the API only reads Postgres and consumes Kafka. Which side owns the event?
- **Assumption:** The agents service is the writer. It stores every event in `investigation_events` and then publishes the same event to the `crypto-investigation-events` topic. The API is the reader: it serves the stored events over `GET /api/investigations/:id/events` and forwards the published events to the SSE channel `investigation-events`. The browser never renders a stream frame directly; the frame only invalidates the cached queries (assumption A33).
- **Rationale:** Storing first means the timeline survives a reconnect and can be rebuilt after the fact, and a broker outage degrades the live view without losing the record. One writer keeps the sequence authoritative.
- **Impact:** `packages/agents-core/src/events.ts`; `packages/messaging/src/topics.ts`; `apps/agents/src/{runner,index}.ts`; `apps/api/src/{app,queries,stream}.ts`; `infra/db/migrations/0013_investigation_events.sql`.

### A42 - The event sequence is allocated by the database, not by the graph

- **Date:** 2026-12-11
- **Status:** Locked for W4
- **Question:** The specialists run in parallel, so the order of the events inside one investigation is decided by the scheduler, not by the code that emits them. What orders the timeline?
- **Assumption:** `investigation_event_counters` holds the next sequence number per investigation. Every insert is one atomic upsert that returns the allocated number, so two parallel specialists can never claim the same `seq`. The table has a global `event_id BIGSERIAL`; that id is the SSE resume cursor, because a per-investigation number is not unique across investigations.
- **Rationale:** A counter allocated in the database survives a restart and cannot collide. The two ids answer two different questions: `seq` orders one case, `event_id` orders the whole stream.
- **Impact:** `packages/agents-core/src/events.ts`; `infra/db/migrations/0013_investigation_events.sql`.

### A43 - The running list is derived from the stored events

- **Date:** 2026-12-11
- **Status:** Locked for W4
- **Question:** The plan wants a "running now" list, but there is no separate run registry.
- **Assumption:** The list is a query over `investigation_events`: the first event (`seq = 0`) carries the alert id and the asset, and an investigation is running while its newest event is not `completed` or `failed`. A run whose newest event is older than ten minutes is dropped, so a crashed run does not stay on the list forever. No row is ever written by a different path, so the list cannot show an investigation that did not start.
- **Rationale:** One table is the only record of a run, and a stale-window rule turns a crashed run into an absent one instead of a permanent spinner.
- **Impact:** `apps/api/src/queries.ts` (`readRunningInvestigations`); `apps/api/src/app.ts`.

### A44 - A redelivered alert replans the same investigation

- **Date:** 2026-12-11
- **Status:** Locked for W4
- **Question:** `agent_plans` has two unique keys: `plan_id` and `(investigation_id, revision)`. The store only handled the first, so a redelivered alert failed with a duplicate-key error on the second.
- **Assumption:** The plan store uses `ON CONFLICT DO NOTHING` without a conflict target, so either key makes the insert a no-op. The first stored plan for an investigation and revision stays the record.
- **Rationale:** The delivery of an alert is at-least-once, so a repeated delivery must not fail the run. The stored plan is the plan that was actually followed, so the first one is the truthful one.
- **Impact:** `packages/agents-core/src/graph/stores.ts`.

### A45 - A case file without a report shows the live timeline

- **Date:** 2026-12-11
- **Status:** Locked for W4
- **Question:** While an investigation runs there is no report yet, so the Case File route used to show "this case file is not available".
- **Assumption:** The Case File route renders the recorded timeline when the events exist and the report does not, and keeps the empty state only when neither exists. The stored events are refetched from the API on every stream frame, so the page fills itself in as the agents work.
- **Rationale:** "Watch it" is a promise the investigations list makes; the route has to honour it.
- **Impact:** `apps/web/src/pages/CaseFilePage.tsx`.

### A46 - `npm start` launches the app stack, not Docker Compose

- **Date:** 2026-12-11
- **Status:** Locked for W6
- **Question:** The plan says the normal start command must run the agents service too, while the repository has no images for the app services.
- **Assumption:** `npm start` runs `scripts/start-services.mjs`: it builds the web app and starts producer, processor, sink, agents and API on the documented ports. Docker Compose keeps only Kafka and TimescaleDB. The API serves the built web app on 3001, so a production-like run is one origin.
- **Rationale:** A Compose profile for services without images would need a Dockerfile per service and a build step the repository does not have. The script keeps one command and one origin without pretending the images exist.
- **Impact:** `scripts/start-services.mjs`; `package.json`.

### A47 - The end-to-end suite runs without paid providers

- **Date:** 2026-12-11
- **Status:** Locked for W6
- **Question:** Playwright journeys must not spend money or need provider keys.
- **Assumption:** The e2e stack runs with `GEMINI_API_KEY` and `OPENROUTER_API_KEY` empty (the agents service then uses its rule-based stub) and `NEWS_PROVIDER=cassette`. The suite is documented in the spec headers; it is not part of the `ci` script because CI has no Kafka or TimescaleDB. The API rate limit is raised for the run with `API_RATE_LIMIT_MAX`, because a polling page legitimately makes more than the public default of 120 requests per minute.
- **Rationale:** The journeys exercise the real routes, database and SSE code; only the model and news provider are swapped for free, deterministic implementations.
- **Impact:** `apps/web/e2e/*.spec.ts`; `playwright.config.ts`; `packages/config/src/index.ts`.

### A48 - The content check reads headings and title/heading props

- **Date:** 2026-12-11
- **Status:** Locked for W6
- **Question:** The plan bans detector jargon from headings outside How it works and the "What is this?" popovers.
- **Assumption:** `scripts/check-content.ts` scans `apps/web/src/**/*.tsx` for `<h1>`-`<h6>` text and `title`/`heading` props, and exempts `HowItWorksPage.tsx`, `glossary.ts` and `WhatIsThis.tsx`. Banned terms are `z-score`, `EWMA`, `Parkinson` and `Kafka`, matched case-insensitively as whole words.
- **Rationale:** Those three files are exactly where the plan allows the technical explanation. Scanning rendered source keeps the check a build gate instead of a browser test.
- **Impact:** `scripts/check-content.ts`; `package.json` (`ci`).

### A49 - Screenshots are named by page, theme and device

- **Date:** 2026-12-11
- **Status:** Locked for W6
- **Question:** Both Playwright projects write the same pages, so a shared file name would let the mobile shot overwrite the desktop one.
- **Assumption:** `apps/web/e2e/screenshots.spec.ts` writes `docs/screenshots/<page>-<theme>-<device>.png`. The case-file shot uses the newest finished investigation from the API, so the image is real data and never a fixture.
- **Rationale:** The plan asks for every page in light/dark and desktop/mobile; distinct names keep all four variants.
- **Impact:** `apps/web/e2e/screenshots.spec.ts`; `docs/screenshots/`.

### A50 - Old headlines are humanised at render time

- **Date:** 2026-12-11
- **Status:** Locked for W6
- **Question:** Reports written before the plain-time rule contain an ISO timestamp inside the stored headline (for example `... at 2026-12-10T13:49:59.999Z`). The headline is stored evidence, so it is not rewritten.
- **Assumption:** New headlines are generated with `plainUtcTime` ("13:49 UTC on 10 December 2026") and the reporter prompt asks for plain dates. The web app runs `humanizeTimestamps` when it displays a stored headline, so old rows read the same way without changing the stored report. The only exemption is the raw report in Technical details.
- **Rationale:** The page copy should be readable, but the stored report must stay byte-for-byte what the agent produced.
- **Impact:** `packages/agents-core/src/time.ts`; `apps/web/src/lib/format.ts`; `apps/web/src/pages/*`.

### A51 - The operator journey is desktop-only

- **Date:** 2026-12-11
- **Status:** Locked for W6
- **Question:** On a phone the header hides the Operator button behind the menu, so the same script would take a different path.
- **Assumption:** The approval journey runs once on the desktop project. The operator controls themselves are still reachable on mobile through the menu, but the journey does not test the menu twice.
- **Rationale:** One deterministic path through the approval workflow is enough to prove it; the responsive pass covers the menu separately.
- **Impact:** `apps/web/e2e/journeys.spec.ts`.

## Open questions

| ID | Question | Needed by | Owner |
|---|---|---|---|
| Q1 | Local Docker only, or a hosted deployment for P5? | P5 | Team |
| Q2 | Which exact Gemini model is available on the project key? | P3 | Team |
| Q3 | Which public sources should be cited for each curated event window? | P4 | Team |
| Q4 | Should the repository move to an organisation, and who are the collaborator accounts? | P5 | Team |
| Q5 | Final course, mentor and team names for the deck and README | P5 | Team |
