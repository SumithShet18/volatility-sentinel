# P3 verification

Status: in progress. Each section records the commands that were actually run and
the observed output. Nothing is marked passing unless the command was executed at
the commit named here.

## P3.0 — Agent tables, schemas, API contract, Agent page and Testcontainers

### Schema and storage

- `infra/db/migrations/0005_agent_layer.sql` adds `agent_plans`, `agent_traces`,
  `handoffs`, `llm_usage`, `daily_llm_cost` and `investigation_requests`.
- `packages/schemas/src/agent.ts` adds the plan, handoff, detailed trace, tool
  invocation, progress, request and usage schemas. `agentIdSchema` moves there
  and gains `verifier`.
- `GET /api/investigations/:id` now returns `report`, `plan`, `plans`, `traces`,
  `handoffs` and `proposal`; the Agent page renders stored plan, handoffs, tool
  calls and threshold proposal with explicit empty states.

### Verification

```
npm run db:migrate
{"level":30,"applied":["0005_agent_layer"],"msg":"migrations complete"}

npm run typecheck            # tsc --noEmit and web typecheck: pass
npm run lint                 # eslint .: pass
npm run format:check         # All matched files use Prettier code style
npx vitest run packages/schemas/test apps/api/test
Test Files  6 passed (6)
     Tests  62 passed (62)
npm run test:coverage
Test Files  17 passed (17)
     Tests  148 passed (148)
All files: 94.49% statements, 89.30% branches, 96.03% lines
npm run test:integration
Test Files  1 passed (1)
     Tests  2 passed (2)   # Timescale migrations + real Kafka round trip
npm run build:web            # vite build: pass
npm run infra:config         # compose config ok
```

At that point the migration check covered `0005_agent_layer`; the integration
suite was extended with `archive_files` in P3.1 and is rerun in the final P3
verification.

## P3.1 — Binance Vision archive 2020–2022 with a pinned manifest

### What changed

- `apps/sink/src/import-candles.ts` gains `--layout=monthly`, `--resume` and
  `--manifest-out`. Each file is hashed before parsing, inserted in one
  transaction, and recorded in `archive_files` (migration `0006`).
- `apps/sink/src/archive-candles.ts` lists monthly files intersecting a
  half-open date range. Binance zero-volume placeholders with corrupt close
  times are skipped and counted; invalid rows that contain trades still fail.
- `infra/archive/binance-1m-2020-2022.manifest.json` pins 101 source files by
  SHA-256, byte size, row count and full-file range.

### Import command

```
npx tsx apps/sink/src/import-candles.ts \
  "--dir=C:\Users\Owner\Downloads\raw_data\raw_data" \
  --from=2020-01-01 --to=2023-01-01 --layout=monthly \
  "--symbols=BTCUSDT,ETHUSDT,SOLUSDT" \
  "--manifest-out=infra/archive/binance-1m-2020-2022.manifest.json" --resume
```

Observed tail:

```
SOLUSDT: 1255415 candles from 29 file(s)
wrote manifest for 101 file(s) to infra/archive/binance-1m-2020-2022.manifest.json
imported 3925964 candles
```

### Stored data

```
symbol  | rows    | first                    | last
BTCUSDT | 1575994 | 2020-01-01 00:00:59.999Z | 2022-12-31 23:59:59.999Z
ETHUSDT | 1575993 | 2020-01-01 00:00:59.999Z | 2022-12-31 23:59:59.999Z
SOLUSDT | 1255415 | 2020-08-11 06:00:59.999Z | 2022-12-31 23:59:59.999Z
manifest: 101 files (36 BTC, 36 ETH, 29 SOL), 4407402 rows
```

The curated 8.2 windows are fully covered where the asset was listed:

- 2020-03-10 → 2020-03-15: BTC/ETH 8640 minutes each; SOL not yet listed.
- 2021-05-17 → 2021-05-22: all three symbols 8640 minutes each.
- 2022-05-07 → 2022-05-14: all three symbols 11520 minutes each.
- 2022-11-06 → 2022-11-14: all three symbols 12960 minutes each.
- Negative control 2022-12-19 → 2022-12-23: all three symbols 7200 minutes each.

Each window therefore includes the 30 days before it inside the imported range.

### Gaps stay gaps

`BTCUSDT-1m-2020-12.csv` contains a zero-volume placeholder with a corrupt
close time. It is skipped (`row_count=44349`), and the surrounding outage stays
empty:

```
SELECT count(*) FROM candles
WHERE symbol='BTCUSDT' AND source='archive'
  AND ts >= '2020-12-21 15:30:00+00' AND ts < '2020-12-21 18:00:00+00';
 rows_in_gap
-------------
           0
```

A sampled hash was recomputed from the source file and matched the manifest:
`sample sha matches: True`.

### Final P3.1 quality gate

```
npm run lint          # pass
npm run format:check  # pass
npm run typecheck     # pass
npm run test:coverage
Test Files  18 passed (18)
     Tests  155 passed (155)
All files: 94.49% statements, 89.30% branches, 96.03% lines
```

## P3.1 rework — data-quality report, manifest verification and analogue index

This section supersedes the P3.1 notes above for the archive deliverable. It was
measured on 2026-12-10 against the pinned 2020-01-01 → 2023-01-01 range.

### What changed

- `apps/sink/src/verify-archive-manifest.ts` recomputes SHA-256, byte size, row
  count and duplicate open times for every file in
  `infra/archive/binance-1m-2020-2022.manifest.json`, writes
  `eval/results/archive-manifest-verification.json` and
  `docs/archive-manifest-verification.md`, and exits non-zero on any mismatch.
  Run with `CANDLE_DIR=<raw root> npm run archive:verify`.
- `apps/sink/src/data-quality.ts` and `data-quality-report.ts` measure coverage
  per symbol and per symbol-month and write `docs/data-quality-report.md`
  (`npm run archive:quality`). Gaps, longest gap, missing minutes, zero-volume
  minutes and duplicate open times are counted from the stored archive candles.
- `apps/sink/src/analogue-index.ts` reuses the live `DetectorEngine` over the
  archive and persists `volatility`, `episodes` and `alerts` with
  `source = 'archive'`. Rows are dense inside an episode and one per 15-minute
  baseline grid step outside it. `build-analogue-index.ts` is the CLI
  (`npm run archive:index -- --symbols=...`), and insert batches are sized from
  the 65535 bind-parameter limit.
- `infra/db/migrations/0010_archive_source.sql` widens the `source` check on
  `volatility`, `episodes` and `alerts` to include `archive`.
- `packages/detector/src/engine.ts` stops its history scan at the first key
  still inside the 24-hour window; candles arrive in time order, so the result
  is identical and the scan is cheaper.
- `packages/schemas` exports `archive` in `sourceSchema`.

### Manifest verification

```
verified 101/101 archive files; wrote eval/results/archive-manifest-verification.json and docs/archive-manifest-verification.md
```

101 files, 101 verified, 0 failed, 0 duplicate open times in the source files.

### Data quality (measured, not estimated)

| Symbol | Candles | Expected minutes | Coverage | Missing minutes | Gaps | Longest gap (min) | Zero-volume minutes | Duplicate open times | Manifest rows |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| BTCUSDT | 1,575,994 | 1,578,240 | 99.86% | 2,246 | 14 | 354 | 138 | 0 | 1,575,994 |
| ETHUSDT | 1,575,993 | 1,578,240 | 99.86% | 2,247 | 14 | 354 | 137 | 0 | 1,575,993 |
| SOLUSDT | 1,255,415 | 1,256,760 | 99.89% | 1,345 | 9 | 284 | 22,143 | 0 | 1,255,415 |

Stored candles equal the manifest row count for every symbol, so the import did
not drop or duplicate a row. SOLUSDT is listed from 2020-08-11, which the
data-quality report marks as a `(partial)` first month.

### Analogue index

```
npm run archive:index -- --from=2020-01-01 --to=2023-01-01 --symbols=BTCUSDT
BTCUSDT: 1575994 candles, 160205 volatility rows, 2028 episodes (2028 closed), 4523 alerts
npm run archive:index -- ... --symbols=ETHUSDT
ETHUSDT: 1575993 candles, 162177 volatility rows, 2135 episodes (2135 closed), 4777 alerts
npm run archive:index -- ... --symbols=SOLUSDT
SOLUSDT: 1255415 candles, 128295 volatility rows, 1691 episodes (1691 closed), 3718 alerts
```

The stored read model is 450,677 `volatility` rows, 5,854 closed `episodes` and
13,018 `alerts`, all with `source = 'archive'`. The live rows (about 1,600 per
symbol around 2026-12-03) are untouched: the upsert only updates a row whose
stored source is `archive`.

### Forward outcomes from the real index

`npm run analogue:prove -- --symbol=BTCUSDT --limit=5` anchors on the real High
episode `BTCUSDT-1672412099999` at 2022-12-30T14:54:59.999Z
(vol15m=0.001046, z=7.0457, volumeRatio=1.4248) and reads the nearest closed
historical episodes:

| Episode | Start | Max tier | Duration (min) | Distance | 1h | 4h | 24h |
| --- | --- | --- | --- | --- | --- | --- | --- |
| BTCUSDT-1601793419999 | 2020-10-04T06:36:59.999Z | High | 18 | 0.5131 | 0.01% | -0.27% | 0.20% |
| BTCUSDT-1593280619999 | 2020-06-27T17:56:59.999Z | Elevated | 23 | 1.0323 | 0.08% | -0.29% | 0.67% |
| BTCUSDT-1670201459999 | 2022-12-05T00:50:59.999Z | Elevated | 16 | 1.0860 | 0.25% | 0.36% | -1.19% |
| BTCUSDT-1603722839999 | 2020-10-26T14:33:59.999Z | High | 169 | 1.1123 | -0.57% | -1.72% | 1.55% |
| BTCUSDT-1666103939999 | 2022-10-18T14:38:59.999Z | Elevated | 21 | 1.1382 | -0.37% | -0.39% | -1.05% |

Forward summary: 1h mean -0.12% / median 0.01% / 60% positive; 4h mean -0.46% /
median -0.29% / 20% positive; 24h mean 0.04% / median 0.20% / 60% positive (5
samples each). The lookahead check reports that every analogue starts at least
24 hours before the anchor. The output is written to
`eval/results/analogue-proof.{json,md}`.

### Resume proof

```
npm run db:import-candles -- "--symbols=BTCUSDT,ETHUSDT,SOLUSDT" --from=2020-01-01 --to=2023-01-01 --layout=monthly --resume
SOLUSDT: 0 candles from 29 file(s)
imported 0 candles
```

All 101 files were reported `skipped (already imported)`; `archive_files` stayed
at 101, so a rerun is idempotent.

### Gates at this commit

```
npm run lint          # eslint .: pass
npm run format:check  # All matched files use Prettier code style
npm run typecheck     # tsc --noEmit + web typecheck: pass
npm run test:coverage
 Test Files  42 passed (42)
      Tests  382 passed (382)
Statements : 92.48% (1649/1783)
Branches   : 81.70% (996/1219)
Functions  : 90.25% (352/390)
Lines      : 93.81% (1518/1618)
npm run infra:config  # docker compose config: pass
```

## P3.2 - Provider abstraction, budgets and cost accounting

### What changed

- `packages/config` gains `agents.budgets.maxOutputTokens`,
  `agents.budgets.maxCostPerCallUsd` and `agents.pricing` (USD per 1M input and
  output tokens for each provider). Prices live in `config/default.yaml`, not in
  code; `LLM_MAX_OUTPUT_TOKENS` and `LLM_MAX_COST_PER_CALL_USD` override the new
  budgets. `superRefine` rejects a per-call reservation above the daily cap and
  zero pricing for a callable provider.
- `packages/agents-core` adds:
  - `usage.ts` - `computeCostUsd`, `InvestigationBudget` (calls, tokens, wall
    clock) and `PostgresUsageStore`.
  - `provider.ts` - `createProviderAdapters` (Gemini primary, OpenRouter
    fallback, only when a key is configured) and `AgentRunner`, which tries the
    primary once, falls back once, applies the node timeout and investigation
    deadline, passes a structured-output schema, records tool calls and settles
    every call in `llm_usage` / `daily_llm_cost`.
  - `errors.ts` - `BudgetExceededError`, `ProviderUnavailableError` and
    `AllProvidersFailedError` carrying each attempt's failure.
- Budget errors are never retried on the fallback: the call, token, time and
  cost caps apply to the whole investigation.

### Ledger invariants

The daily ledger reserves the configured worst-case cost before each network
call and settles to the measured cost afterwards. Two defects were found by the
Postgres integration test and fixed in this phase:

1. Unqualified numeric parameters were inferred as `text`, so Postgres rejected
   the upsert (`inconsistent types deduced for parameter $2`). Every money
   parameter is now cast with `::numeric`.
2. Settlement used two statements, so a retried `call_id` subtracted the
   reservation twice and under-counted the day. Insert and settlement are now a
   single statement guarded by `EXISTS (SELECT 1 FROM ins)`, so a duplicate
   `call_id` is a no-op for both tables.

### Verification

```
npm run lint           # eslint .: pass
npm run format:check   # All matched files use Prettier code style
npm run typecheck      # tsc --noEmit + web typecheck: pass
npm run test:coverage
Test Files  20 passed (20)
     Tests  177 passed (177)
All files: 93.03% statements, 85.51% branches, 90.81% functions, 94.81% lines
packages/agents-core/src: 86.48% statements, 84.05% lines
npm run test:integration
Test Files  1 passed (1)
     Tests  3 passed (3)   # migrations, LLM ledger, real Kafka round trip
```

`aiInvoke` (the thin `generateText` wrapper in `provider.ts`) is not covered by
unit tests because it performs a network call; every other code path in
`AgentRunner` is exercised through an injected `InvokeFn`. The real provider
path is exercised in P3.6 when the agents service runs against a configured key.

## P3.3 - Twelve deterministic, zod-typed tools

### What changed

- `packages/agents-core/src/tools/` adds one module per tool plus a shared
  executor in `types.ts` and statistics helpers in `stats.ts`.
- The executor validates the input with zod, enforces `agents.tools.timeoutMs`
  with an `AbortController`, validates the output, and returns
  `{ toolCallId, name, args, output?, outputHash, latencyMs, ok, error? }`.
  Failures are data, not exceptions, so a node can degrade.
- `index.ts` holds the registry, the per-agent tool allow-list from section 7.2,
  and `createAiTools`, which binds the deterministic tools as AI SDK tools and
  throws on failure so the model sees a tool error rather than bad data.
- `grounded_news_search` queries the configured provider as of `alert.ts`,
  sanitises external text, drops undated/out-of-window/post-alert/non-HTTP
  results, and returns `available: false` when no provider is configured.
- `risk_score` is pure: weighted z, volume, peer and analogue components with
  configured bands; the LLM may only adjust it within the guardrail bounds.
- Config gains `agents.news.endpoint`, `agents.tools.{timeoutMs,defaults,risk}`
  and the env overrides `NEWS_ENDPOINT` and `TOOL_TIMEOUT_MS`. Risk weights must
  sum to 1 and bands must ascend.
- `Queryable` now accepts a readonly parameter array and any row type, so the
  tools can reuse the same interface as the usage ledger.
- `docs/agents.md` documents the catalogue; assumptions A14 (twelfth tool) and
  A15 (alert-anchored reads) are recorded in `docs/decisions-open.md`.

### Verification

```
npm run lint           # eslint .: pass
npm run format:check   # All matched files use Prettier code style
npm run typecheck      # tsc --noEmit + web typecheck: pass
npx vitest run
Test Files  22 passed (22)
     Tests  218 passed (218)
npm run test:coverage
Test Files  22 passed (22)
     Tests  218 passed (218)
All files: 94.24% statements, 83.18% branches, 94.56% functions, 96.08% lines
packages/agents-core/src/tools: 95.77% statements, 80.28% branches, 97.79% lines
npm run test:integration
Test Files  1 passed (1)
     Tests  4 passed (4)   # migrations, LLM ledger, Kafka, real-Postgres tools
```

The integration test inserts candles, volatility rows, an alert, an open episode,
a closed analogue episode, a detector config and a pending proposal, then runs
`get_alert_context`, `get_detector_snapshot`, `get_returns_multi_horizon`,
`find_similar_episodes`, `risk_score` and `get_threshold_config` through the real
executor. It asserts the 60-minute return is 2%, the analogue's 1h/4h/24h forward
returns are 1%/-2%/5%, and the deterministic risk score is 61 (Medium).

## P3.4 pre-work (a)-(d): recall tool, read-only tools, lookahead guard, deliverable audit

### What changed

- **Recall.** `recall_past_investigations` is the thirteenth deterministic tool
  (`packages/agents-core/src/tools/recall.ts`). It returns investigations for a
  symbol whose `created_at` and `inserted_at` are both strictly before
  `alert.ts`, with risk level, headline and the stored executive summary. It is
  bound to the Supervisor and the Historical Analogue.
- **Read-only tool database.** Migration `0007_readonly_role.sql` plus
  `apps/sink/src/readonly-role.ts` (CLI `npm run db:readonly-role`) create or
  rotate `volsentry_readonly` with `default_transaction_read_only=on` and
  `SELECT`-only grants. `packages/agents-core/src/tools/db.ts` adds
  `createToolDatabase`, which sets `statement_timeout` and
  `idle_in_transaction_session_timeout` below `agents.tools.timeoutMs`, and
  `verify()` fails closed on a writable pool or a superuser.
- **Config.** `database.readOnlyUrl` (`DATABASE_READONLY_URL`) and
  `agents.tools.statementTimeoutMs` (`TOOL_STATEMENT_TIMEOUT_MS`, default 8000)
  were added; `parseConfig` rejects a statement timeout that is not shorter than
  the tool timeout. `agents.routing.{marketElevatedVolumeRatio,systemicPeerCount}`
  moves the routing thresholds out of code for P3.4.
- **Lookahead guard.** Every database-backed tool now filters rows after the
  alert in code as well as in SQL, `alert_context`/`thresholds` bound their
  queries by `alert.ts`, and `analogues` reads the feature row only at or before
  the alert.
- **Traces.** `provider.ts` now exposes the model's own `steps` (per-step tool
  calls and token usage); `packages/agents-core/src/traces.ts` turns them into
  `toolInvocation` and `agentTrace` rows, so a call is recorded from the model's
  step result rather than only from executor logs.

### Verification

```
npm run lint           # eslint .: pass
npm run format:check   # All matched files use Prettier code style
npm run typecheck      # tsc --noEmit + web typecheck: pass
npx vitest run
Test Files  23 passed (23)
     Tests  232 passed (232)
npm run test:coverage
Statements : 90.82% (950/1046)
Branches   : 75.75% (500/660)
Functions  : 87.85% (188/214)
Lines      : 92.14% (891/967)
npm run test:integration
Test Files  1 passed (1)
     Tests  5 passed (5)
```

The lookahead suite (`packages/agents-core/test/tools/lookahead.test.ts`) adds
one case per tool proving a post-`alert.ts` row never changes the output, and
asserts `risk_score` reads no rows at all. The integration suite proves the tool
pool can `SELECT` but its `INSERT` is rejected both by the read-only session and
by missing grants, that `pg_sleep` is cancelled by `statement_timeout`, and that
`verify()` rejects the writable superuser pool.

### Deliverable audit (P3.0-P3.2)

| Deliverable | Evidence |
|---|---|
| Agent tables and schemas | `0005_agent_layer.sql`: `agent_plans`, `agent_traces`, `handoffs`, `llm_usage`, `daily_llm_cost`, `investigation_requests`; `packages/schemas/src/agent.ts` |
| Agent page shell reading the API | `apps/web/src/pages/AgentsPage.tsx`, `apps/web/src/lib/api.ts` |
| 2020-2022 archive import | `candles` source `archive`: BTC 1,575,994; ETH 1,575,993; SOL 1,255,415 (from 2020-08-11); 4,407,402 rows / 101 files |
| Pinned file manifest | `infra/archive/binance-1m-2020-2022.manifest.json`, mirrored in `archive_files` (101 rows, 4,407,402 rows) |
| Provider abstraction and budgets | `packages/agents-core/src/provider.ts`, `usage.ts`; `agents.pricing`, `agents.budgets`, daily ledger |
| Deterministic tools | `packages/agents-core/src/tools/*` (13 tools) with unit and integration tests |

No P3.0-P3.2 deliverable was found missing. Parquet export under `data/` is
deferred to P4 by assumption A11 and is not claimed here.

## P3.4 - Supervisor graph, plans, traces, joins, checkpoints

### What changed

- **Graph.** `packages/agents-core/src/graph/graph.ts` compiles a LangGraph
  `StateGraph` with nodes `supervisor`, `anomaly_investigator`,
  `market_analyst`, `historical_analogue`, `news_intelligence`,
  `short_circuit`, `collect_findings`, `supervisor_review`, `recheck`,
  `handoff`, `risk_assessor` and `reporter`. `runInvestigation` and
  `resumeInvestigation` are the only entry points.
- **Plan before specialists.** `supervisor` validates the route, builds an
  `AgentPlan` with zod, and writes it through `PlanStore` at revision 0 before
  any specialist node runs. A short circuit writes the single permitted
  revision 1 with `selectedBy: 'revision'`.
- **Routing policy.** `graph/routing.ts` holds `selectRoute`,
  `shortCircuitRoute` and `buildPlan` as pure functions over
  `agents.routing`. The stored `Route` separates mandatory, selected and model
  additions; P3.4 leaves model additions empty.
- **Model-step traces.** `traces.ts` turns each `InvocationStep` from the
  model into an `agent_traces` row containing the tool input, output,
  `outputHash`, latency when the executor measured it, and the step's token
  usage. `graph/specialists.ts` produces a `SpecialistRunner` that binds the
  agent's tools and keeps the provider's steps, so a call the provider executed
  without the local executor is still recorded.
- **Explicit join.** Both branches converge on `collect_findings`, which
  records `joinedFindings` before `supervisor_review` and `risk_assessor`.
- **Re-check and handoffs.** A confidence conflict triggers at most one
  re-check, recorded as a `handoff` with `status: 'completed'` and depth 1. A
  depth-3 request is persisted with `status: 'rejected'` and never runs;
  execution stays capped at 2. Migration `0008_handoff_depth.sql` widens the
  stored depth range to 1..3 so the refusal is evidence.
- **Checkpointer.** The graph accepts any LangGraph checkpointer. The service
  passes a `PostgresSaver`; the integration suite proves a crash after the
  Supervisor checkpoint resumes on the same `thread_id` and does not duplicate
  the plan.
- **Stores.** `graph/stores.ts` provides in-memory and Postgres implementations
  of `PlanStore`, `TraceStore` and `HandoffStore`; `PostgresUsageStore` keeps
  the cost ledger unchanged.

### Verification

```
npm run lint           # eslint .: pass
npm run format:check   # All matched files use Prettier code style
npm run typecheck      # tsc --noEmit + web typecheck: pass
npm run test:coverage
Test Files  27 passed (27)
     Tests  252 passed (252)
Statements : 90.93% (1144/1258)
Branches   : 77.48% (640/826)
Functions  : 88.23% (255/289)
Lines      : 92.49% (1072/1159)
npm run test:integration
Test Files  1 passed (1)
     Tests  6 passed (6)
```

`packages/agents-core/test/graph/graph.test.ts` covers the six required
scenarios and asserts plan, route and handoff records each time:

| Scenario | Assertion |
|---|---|
| Short circuit | anomaly alone -> risk; plan revision 1 skips market/analogue/news |
| High single-asset with news | anomaly + market + analogue + news run in parallel; four findings joined |
| High systemic without news | anomaly + market + analogue run; news skipped |
| News unconfigured | news tool returns `available: false`, no news node |
| Conflict | exactly one re-check handoff, then risk |
| Handoff depth 3 | request stored `rejected`, target never runs |

`packages/agents-core/test/graph/routing.test.ts` unit-tests the policy, and
`test/graph/specialists.test.ts` proves the model-step trace mapping and the
structured-answer to handoff conversion. The Postgres store and checkpointer
cases live in `test/integration/infra.test.ts` and assert one `agent_plans`
row, five `agent_traces` rows (four specialists plus one re-check) with hashed
tool calls, and the completed re-check handoff.

## P3.5 - Guardrails

### What changed

- **Schema retry and fallback.** `graph/specialists.ts` parses every model
  answer with zod. A validation failure is retried once with the validation
  issues in the prompt. A second failure throws `StructuredOutputError`; the
  graph catches it and substitutes a deterministic finding marked `degraded`,
  so one bad response never fails the investigation.
- **Groundedness.** `guardrails.ts` extracts numeric claims (dates excluded),
  compares them with the numbers in the specialist's own tool outputs inside
  `agents.guardrails.groundednessTolerance`, and treats percentages as
  fractions. An ungrounded summary is replaced by a deterministic finding and
  flagged `ungrounded_numbers:<agent>`. The report draft records the score,
  checked count and ungrounded tokens.
- **Citations.** `checkCitations` accepts only URLs found in
  `grounded_news_search` metadata. A rejected citation sets
  `citation_rejected` and is never copied into the report.
- **Risk adjustment.** `risk_assessor` starts from the deterministic score and
  accepts an optional injected adjustment only when it is an integer inside
  `agents.guardrails.maxRiskAdjustment` and carries a non-empty justification.
  Otherwise the adjustment stays 0 and the run is flagged
  `risk_adjustment_rejected`. The schema enforces
  `score = clamp(deterministic + adjustment, 0, 100)` and `|adjustment| <= 15`.
- **Prompt injection.** Findings passed between agents and news snippets are
  wrapped in `<untrusted_data>` delimiters; a closing delimiter in external text
  is neutralised. Tool bindings stay read-only.
- **No trading advice.** `packages/schemas/src/advice.ts` rejects buy/sell,
  long/short, price-target and stop language. The specialist answer schema, the
  graph guard and the persisted report schema all apply it.
- **Config.** `agents.guardrails.{groundednessTolerance,maxRiskAdjustment}` were
  added to `config/default.yaml` and validated by `packages/config`.

### Verification

```
npm run lint           # eslint .: pass
npm run format:check   # All matched files use Prettier code style
npm run typecheck      # tsc --noEmit + web typecheck: pass
npx vitest run
Test Files  28 passed (28)
     Tests  270 passed (270)
npm run test:coverage
Statements : 90.51% (1317/1455)
Branches   : 77.66% (737/949)
Functions  : 88.14% (290/329)
Lines      : 92.24% (1225/1328)
npm run test:integration
Test Files  1 passed (1)
     Tests  6 passed (6)
```

`packages/agents-core/test/guardrails.test.ts` covers number extraction,
tolerance, percentage-as-fraction, ungrounded rejection, citation acceptance and
rejection, delimiter escaping, and risk-adjustment bounds.
`packages/agents-core/test/graph/graph.test.ts` adds graph-level cases for a
thrown specialist, an ungrounded summary, trading advice, a fabricated
citation, an accepted adjustment and a rejected out-of-range adjustment.

## P3.6 - News providers, cassettes, cache and credit cap

### What changed

- **Provider interface.** `packages/agents-core/src/news/` adds a
  provider-neutral `NewsProvider` contract and `NewsQuery`. The tool only
  exposes the answering provider in its `provider` field.
- **Tavily.** `TavilyProvider` is the live primary. It sends `topic: news`,
  `search_depth: basic`, day-resolution `start_date`/`end_date`,
  `filter_by_published_date: true` and `include_published_date: true`, and
  records one credit per call.
- **Cassettes.** `NewsCassetteProvider` reads `eval/news-cassettes/*.json`. Every
  replay run uses it automatically when a provider is configured; it is
  deterministic and free. `eval/news-cassettes/events.json` lists the labelled
  events and assets. The committed snapshots cover 5 events across 14
  event/asset pairs.
- **No GDELT runtime.** The config enum is `tavily | cassette | none`; there is
  no GDELT provider in the service.
- **Anchoring and filters.** The tool always uses `[alert.ts - windowHours,
  alert.ts]`, ignores any `asOf` input for the anchor while recording it as
  `requestedAsOf`, and drops undated, future, stale, non-HTTP, irrelevant,
  duplicate-URL and near-duplicate-title results. In replay mode a
  day-resolution result on the alert day is dropped unless a time before the
  alert is available. Text is stripped of markup and control characters and
  wrapped in `<untrusted_data>`.
- **Cache.** `PostgresNewsCache` keys by provider, normalised query and exact
  window. Live entries use `agents.news.cacheTtlSeconds`; cassette entries have
  no expiry. `0009_news.sql` adds `news_cache`.
- **Credit cap.** `PostgresNewsCreditLedger` reserves a credit atomically against
  `agents.news.dailyCreditCap` before a Tavily call and releases it on failure.
  `0009_news.sql` adds `news_credit_usage`. A refusal returns
  `available: false, reason: "daily news credit cap reached"`.
- **Per-investigation cap.** The tool accepts a shared budget object and returns
  `available: false, reason: "per-investigation news call cap reached"` once
  `agents.news.maxCallsPerInvestigation` is spent. Cache hits do not consume the
  budget. Creating that object per investigation is P3.7 service wiring.
- **No evidence is valid.** No provider, a provider outage, an empty cassette or
  an empty result set all return a schema-valid result; the report can state
  that no news evidence was found instead of inventing a catalyst.
- **Cassette script.** `npm run news:cassettes` drives Tavily over each labelled
  event with a two-day lead-in and an event-specific query, applies the same
  relevance, URL and duplicate filters before writing, writes one cassette per
  event/asset, and stores `count: 0` plus a reason when nothing is returned, no
  key is available, or no result passes the filters.
- **Limitations.** `docs/limitations.md` records day-resolution dates, cassette
  coverage, empty committed cassettes pending a key, and the absence of a GDELT
  runtime provider.

### Verification

```
npm run lint           # eslint .: pass
npm run format:check   # All matched files use Prettier code style
npm run typecheck      # tsc --noEmit + web typecheck: pass
npx vitest run
Test Files  32 passed (32)
     Tests  327 passed (327)
npm run test:coverage
Statements : 91.53% (1546/1689)
Branches   : 80.78% (925/1145)
Functions  : 87.39% (326/373)
Lines      : 92.71% (1426/1538)
packages/agents-core/src/tools: 85.67% branches (287/335)
npm run test:integration
Test Files  1 passed (1)
     Tests  7 passed (7)
```

`packages/agents-core/test/news/filter.test.ts` covers markup and entity
sanitisation, canonical URLs, relevance aliases, the replay same-day rule,
window filtering and duplicate removal.
`packages/agents-core/test/news/providers.test.ts` covers Tavily request flags,
typed provider failures, date-resolution classification, cassette matching,
empty cassettes, invalid files, provider selection and the committed cassette
catalogue.
`packages/agents-core/test/news/cache.test.ts` covers Postgres and in-memory
cache TTLs, cached provider reasons, the atomic credit cap and reservation
release.
`packages/agents-core/test/tools/news.test.ts` covers the no-provider result,
live Tavily, replay cassettes, cache hits, the per-investigation call cap,
cache/ledger outages, budget refusal, provider failure, citation sources,
prompt-injection handling and the executor contract.
`packages/agents-core/test/tools/stats.test.ts` covers the descriptive
statistics, return alignment, percentile edges and timestamp helpers.
`packages/agents-core/test/provider.test.ts` adds the single-provider,
wall-clock exhaustion and external-cancellation paths.
`test/integration/infra.test.ts` adds a real TimescaleDB test for `news_cache`
and `news_credit_usage`.

The committed cassettes were generated with `TAVILY_API_KEY` set. The 14
event/asset cassettes contain 12 filtered articles across 4 cassettes and 10
empty cassettes; each empty cassette records whether the provider returned
nothing or nothing passed the filters. Empty cassettes are valid no-evidence
snapshots, not invented news. The evaluation must report the share of cases with
news evidence.

## P3.7 - Agents service, persistence, publish, Telegram and admin wiring

### What changed

- `apps/agents` is a runnable service. It consumes the `alerts` topic with
  at-least-once delivery, routes invalid messages to the DLQ, commits offsets
  after each alert, and exposes `/healthz`, `/readyz` and `/metrics`.
- `packages/agents-core/src/persistence.ts` adds `PostgresInvestigationStore`
  (idempotent `investigations` and `threshold_proposals` writes), `readAlertSignal`,
  `claimInvestigationRequest` (`FOR UPDATE SKIP LOCKED`) and
  `finishInvestigationRequest`.
- `packages/agents-core/src/graph/report.ts` builds the full
  `InvestigationReport` from terminal graph state: report fields, recommended
  monitoring actions, trace totals and usage. It throws rather than inventing a
  missing risk, route or draft.
- The graph now appends `trace` entries for the Supervisor, specialists, Risk
  Assessor and Reporter, and carries schema-validated analogues from local
  `find_similar_episodes` executions into state.
- The runner wires Postgres plan/trace/handoff/usage stores, the Postgres
  checkpointer, the news cache and credit ledger, a fresh per-investigation news
  counter, report assembly, persistence, publication and Telegram notification.
- Telegram delivery is endpoint/timeout configured and only reads the bot token
  from the environment. High and Critical reports are sent; delivery failure is
  logged without invalidating the report.
- `POST /api/admin/investigations` queues a manual request for a stored alert,
  returns `202` with the request id, and returns `404` for an unknown alert.
  The service claims and runs queued requests on `agents.service.manualPollMs`.
- Prometheus counters cover investigation status/duration, LLM tokens and cost,
  news credits consumed and news cache hits.
- Config adds `services.agentsPort` (3005) and `agents.service.manualPollMs`.

### Verification

```
npm run lint           # eslint .: pass
npm run format:check   # All matched files use Prettier code style
npm run typecheck      # tsc --noEmit + web typecheck: pass
npx vitest run
Test Files  40 passed (40)
     Tests  357 passed (357)
npm run test:coverage
Statements : 92.38% (1626/1760)
Branches   : 81.70% (987/1208)
Functions  : 90.20% (350/388)
Lines      : 93.73% (1496/1596)
packages/agents-core/src/tools: 85.84% branches (330/385)
npm run test:integration
Test Files  1 passed (1)
     Tests  7 passed (7)
npm run infra:config   # docker compose config: pass
```

New tests cover the report builder (`packages/agents-core/test/graph/report.test.ts`),
Postgres persistence and manual-request claiming
(`packages/agents-core/test/persistence.test.ts`), the runner end-to-end with
injected provider/adapter/invoke fakes (`apps/agents/test/runner.test.ts`),
Telegram delivery (`apps/agents/test/telegram.test.ts`), routing signals and
metrics (`apps/agents/test/signals.test.ts`), plus the API manual investigation
queue and unknown-alert paths (`apps/api/test/app.test.ts`).

`test/integration` continues to require Docker; it exercises the real
TimescaleDB news cache and credit ledger. No live Tavily call is made by the
unit or integration suites.

## P3.8 - Failure injection, docs and quality gates

### Failure injection

`packages/agents-core/test/graph/failure-injection.test.ts` runs the graph under
each required failure and validates the assembled `InvestigationReport` against
the schema:

| Injected failure | Expected report evidence |
|---|---|
| Both LLM providers down (`AllProvidersFailedError`) | valid report, `anomaly_investigator_degraded`, deterministic degraded finding |
| Malformed structured output after the retry (`StructuredOutputError`) | valid report, `market_analyst_degraded` |
| Tool timeout (`Error('tool timed out ...')`) | valid report, `historical_analogue_degraded` |
| Budget exhaustion (`BudgetExceededError`) | valid report, `anomaly_investigator_degraded` |
| No news provider | valid report, `news_unconfigured`, empty sources, "No dated news evidence" action |

The report builder itself refuses to invent a missing risk, route or draft
(`packages/agents-core/test/graph/report.test.ts`). Provider fallback, node
timeouts, wall-clock exhaustion and daily cost refusal remain covered in
`packages/agents-core/test/provider.test.ts`; executor timeouts remain covered in
`packages/agents-core/test/tools/db-tools.test.ts`.

### Docs

- `docs/agents.md` now documents the service wiring, manual request claiming,
  persistence/publication/Telegram order and metrics.
- `docs/limitations.md` records that the cache, credit ledger and
  per-investigation counter are active in the service rather than pending.
- `docs/verification-p3.md` records the P3.7 and P3.8 evidence and the measured
  gate output.

### Agent page

`apps/web/src/pages/AgentsPage.tsx` now renders the report sections that the
schema carries: specialist findings, historical analogues, recommended actions,
sources, trace, groundedness, route, risk and the threshold proposal. The page
subscribes to the `investigations` SSE channel and reloads the list and the open
report from the API when a report is published; it never renders an event body
directly. `apps/web/test/agents-page.test.tsx` covers the rendered sections with
a stubbed API.

### Final gates

```
npm run lint           # eslint .: pass
npm run format:check   # All matched files use Prettier code style
npm run typecheck      # tsc --noEmit + web typecheck: pass
npm run test:coverage  # 40 files / 357 tests; gates pass
npm run infra:config   # docker compose config: pass
npm run test:integration
Test Files  1 passed (1)
     Tests  7 passed (7)
```

P3 is tagged `p3` only after these commands pass on the committed tree.

## P3.9 - Section 7.2 agents and tools completed

### What changed

- The Supervisor allow-list is exactly `get_alert_context`, `get_detector_snapshot`
  and `get_threshold_config`; the Supervisor is now a model-backed node that may
  add `market_analyst`, `historical_analogue` or `news_intelligence` on top of the
  deterministic policy route. It can never remove a policy specialist. Its plan
  records `selectedBy: 'supervisor'` and the additions in `llmAdditions`; a
  provider failure records `supervisor_degraded` and keeps the policy route.
- The Risk Assessor is model-backed with `risk_score` and `get_threshold_config`.
  The deterministic `scoreRisk` result is still computed first and is the floor;
  the model adjustment is clamped by `agents.guardrails.maxRiskAdjustment`, needs
  a written justification, and is rejected with `risk_adjustment_rejected`.
- The Reporter is model-backed with no tools. Its headline and executive summary
  are checked for trading advice and groundedness against the numbers in the
  terminal state; a rejection falls back to the deterministic draft and records
  `reporter_trading_advice` or `reporter_ungrounded`.
- `recall_past_investigations` now takes `symbol`, `regime` (trigger tier) and
  `windowHours` (default `agents.tools.defaults.recallWindowHours`). It joins the
  investigation to its episode and only returns rows whose investigation,
  persist time **and** episode close all precede `alert.ts`. Each row carries the
  later outcome (`maxTier`, `durationMinutes`, `escalated`, `subsided`).
- `find_similar_episodes` keeps its indexed elevated-peer count as the
  "correlation state"; the approximation and its rationale are recorded as
  assumption A28 and as P5 backlog item 11.

### Verification

```
npx vitest run packages/agents-core/test/graph/specialists.test.ts \
  packages/agents-core/test/graph/graph.test.ts \
  packages/agents-core/test/tools/db-tools.test.ts \
  packages/agents-core/test/tools/lookahead.test.ts
Test Files  4 passed (4)
     Tests  67 passed (67)

npm run lint           # eslint .: pass
npm run format:check   # All matched files use Prettier code style
npm run typecheck      # tsc --noEmit + web typecheck: pass
npm run test:coverage
Test Files  42 passed (42)
     Tests  393 passed (393)
Statements 92.39% (1762/1907), Branches 82.02% (1063/1296),
Functions 90.02% (370/411), Lines 93.70% (1623/1732)
npm run infra:config   # docker compose config: pass
```

**NOT RUN:** a live end-to-end investigation against Gemini/OpenRouter, Tavily and
Telegram. All model output in this section is exercised with injected invokers
and the tests prove the schema, guardrail, trace and report paths, not a live
provider call. P5 backlog item 1 keeps that run open.

## P3.9 hardening - the live investigation path, measured

### What was wrong when the first live run was attempted

The first live run failed in ways the injected tests could not show:

- `find_similar_episodes` timed out after 10 s on the 2020-2022 archive. The
  elevated-peer count was a correlated subquery per candidate episode, so it
  scanned every `volatility` chunk once per episode. The query now computes the
  peer count in one grouped pass, and migration `0012_elevated_peer_index.sql`
  adds the partial index `(ts, symbol) WHERE tier <> 'Normal'` that the pass
  needs. The same query returns the same five analogues for the same anchor in
  about 4.9 s, measured in `psql` on the archive.
- A handoff to the supervisor (a non-specialist) crashed the graph, and a
  self-handoff could not be persisted under the handoff schema. Both are now
  refused: the target never runs, the run continues, and the refusal is
  flagged (`handoff_rejected:<agent>`).
- A failed tool execution returned an empty `outputHash`, which the report
  schema rejects (`min(1)`). The failure path now hashes the error object.
- `ToolDatabase.verify()` compared `statement_timeout` to the string `8000ms`,
  but Postgres reports `8s`. `parsePostgresDurationMs` compares durations.
- Groundedness rejected dates ("December 30, 2022") and time units ("24h") as
  unsupported numbers. `stripTemporal` now removes ISO timestamps, named dates,
  month-year pairs and standalone calendar years, and a number with an explicit
  time unit is also compared in minutes (assumption A29).
- The Risk Assessor reported every failure as "risk adjustment rejected by
  guardrail" and dropped the model's usage. A provider failure is now
  `risk_assessor_degraded`, a guardrail rejection is `risk_adjustment_rejected`,
  both keep the real error in the trace, and the model's token usage survives a
  rejection. The written justification is grounded like any other agent text
  (assumption A30).
- The report's analogue list had no asset, so a cross-asset analogue was
  indistinguishable from one of the alert's own; the row now carries the symbol
  (assumption A31). A re-check that actually ran is now counted in
  `route.rechecks`, and a reporter that produced grounded prose is not marked
  degraded because an earlier node was.

### The live run (real providers)

`npm run agents:live-smoke -- BTCUSDT-1672412099999 open` against the archived
alert of 2022-12-30, with `PRIMARY_LLM_PROVIDER=gemini`,
`FALLBACK_LLM_PROVIDER=openrouter` and `NEWS_PROVIDER=tavily`. The model id is
`gemini-3.5-flash-lite`; `gemini-2.5-flash` is no longer served to new users
and now fails at the provider.

Stored investigation id:
`BTCUSDT-1672412099999:manual:live-smoke-1796882385277`.

| Agent | Status | Tool calls actually executed |
|---|---|---|
| supervisor | completed | `get_alert_context`, `get_detector_snapshot`, `get_threshold_config` |
| anomaly_investigator | completed | `get_vol_stats`, `get_baseline_distribution`, `get_recent_alerts` |
| market_analyst | completed | `get_returns_multi_horizon`, `get_volume_surge`, `get_cross_asset_correlation` |
| historical_analogue | completed | `find_similar_episodes`, `recall_past_investigations` |
| news_intelligence | completed | `grounded_news_search` |
| risk_assessor | completed | `risk_score`, `get_threshold_config` |
| reporter | completed | none |

Measured report values:

- risk: Medium, deterministic 50, adjustment 0, score 50/100;
- groundedness: score 1, 37 numbers checked, 0 ungrounded;
- analogues: 5, all `BTCUSDT` closed episodes from 2020-2022;
- sources: 2 live Tavily URLs;
- degraded flags: none;
- usage: 24,282 tokens, USD 0.0118;
- wall clock: 43.7 s.

Every number above is read back from the stored `investigations` and
`agent_traces` rows of that run, not from the model's own summary.

### Gates at this commit

```
npm run lint           # eslint .: pass
npm run format:check   # All matched files use Prettier code style
npm run typecheck      # tsc --noEmit + web typecheck: pass
npm run test:coverage
Test Files  43 passed (43)
     Tests  403 passed (403)
Statements 92.63% (1810/1954), Branches 81.86% (1097/1340),
Functions 89.97% (377/419), Lines 93.91% (1666/1774)
npm run infra:config   # docker compose config: pass
```

**NOT RUN:** the Telegram delivery path. `TELEGRAM_ENABLED` was `false` for
these runs, so no message was sent and no Telegram response id exists. The
Telegram send is covered by the service tests, not by a live send. P5 backlog
item 1 keeps the live Telegram send open.

