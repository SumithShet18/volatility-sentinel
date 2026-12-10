# P5 backlog — deferred items

This is the honest list of work that the current tree does **not** do. Each item
names what is missing, why it was deferred, and the acceptance test that would
close it. Nothing here is claimed as implemented anywhere else in the docs.

## 1. Live end-to-end smoke run (LLM + Tavily + Telegram)

- **Missing:** the Telegram delivery path was never exercised live. The model
  and news legs are done: a real alert ran through Gemini (with OpenRouter as
  fallback), a live Tavily search and the real archive, and the stored report
  was read back. `TELEGRAM_ENABLED` was `false` for those runs, so no message
  was sent and no Telegram response id exists.
- **Why deferred:** the Telegram bot token was not configured for the live run,
  and a send that fails for a transport reason would say nothing about the
  investigation path, which is covered by the measured run in
  `docs/verification-p3.md` (P3.9 hardening).
- **Status:** **PARTLY RUN**. Live LLM and live Tavily are **DONE** (stored
  investigation `BTCUSDT-1672412099999:manual:live-smoke-1796882385277`, every
  agent executed with exactly the tools of the section 7.2 table, 24,282 tokens,
  USD 0.0118, groundedness 1.0, 5 analogues, 2 live sources). The live
  Telegram send is **NOT RUN**. Never treat the harness as proof of a live
  call: every number above is read back from the stored `investigations` and
  `agent_traces` rows.
- **Acceptance:** start `docker compose up -d --wait`, the producer, processor,
  sink and agents service against real keys, replay one labelled 8.2 window, and
  paste the stored `investigations` row, the published message and the Telegram
  response id. Mark `MOCK`/`LIVE` on every number that comes from a model.

## 2. Verifier send-back loop

- **Missing:** the graph has no `verifier` node. Groundedness, citations, advice
  and risk bounds are enforced deterministically after every specialist, and a
  failure degrades that finding (assumption A20), but the specification's
  "Verifier with one send-back" (P3.4) is not implemented.
- **Why deferred:** A20 chose degradation over a second model pass, because a
  send-back doubles the per-node token cost and can loop; the deterministic
  guardrail already prevents ungrounded text reaching the report.
- **Acceptance:** add a `verifier` node that may return one finding to its
  author with the failing claim, bound it to one round, and store both attempts
  in `agent_traces`. Keep the deterministic check as the final gate.

## 3. Applying an approved threshold proposal

- **Missing:** `POST /api/threshold-proposals/:id/approve` records
  `status/decided_at/decided_by` only. Nothing writes a new config version or
  changes the running detector (assumption A23).
- **Why deferred:** a live config write needs a versioned store and a rollout
  story; the project has one static `config/default.yaml`.
- **Acceptance:** an approved proposal produces a new versioned detector config
  that the processor loads on restart, with an audit row naming the proposal, and
  `get_threshold_config` reports the new active version.

## 4. SSE progress for a running investigation

- **Missing:** the API streams `volatility`, `alerts` and `investigations` (a
  finished report). There is no per-node progress channel, so the Agent page
  cannot show a plan or trace while the graph is still running.
- **Why deferred:** P3.7 streamed the finished report; live progress needs a
  progress topic, a schema and a reconnect-safe sequence number.
- **Acceptance:** a manual investigation emits at least one progress event per
  completed node, the Agent page renders it, and a reconnect resumes from the
  last sequence without replaying the whole run.

## 5. Parquet export of candles and volatility

- **Missing:** assumption A11 defers a `data/` Parquet export to P4. Only the
  Timescale tables hold the archive.
- **Why deferred:** no evaluation consumer exists yet; the TypeScript evals read
  Postgres directly.
- **Acceptance:** a reproducible `npm run export:parquet` writes one file per
  symbol and table from the same pinned range, and the evaluation reads it.

## 6. Grafana dashboard and CI hardening

- **Missing:** `/metrics` exposes investigation status/duration, LLM
  tokens/cost, news credits, cache hits, consumer lag and detector latency, but
  no Grafana dashboard is committed in `infra/`. CI (`.github/workflows/ci.yml`)
  runs lint, format, typecheck, coverage, the compose config check and the
  Testcontainers suite, but it does not build images, run a secret scan or run
  `npm audit`. Dependabot is configured (`.github/dependabot.yml`).
- **Why deferred:** the local quality gates are what the course checks; the
  extra CI jobs are P5 hardening.
- **Acceptance:** `infra/grafana/` holds a provisioned dashboard JSON that loads
  with the compose profile, and CI adds image builds, a secret scan and
  `npm audit --audit-level=high`.

## 7. Container images for the five Node services

- **Missing:** `infra/docker-compose.yml` starts only Kafka and TimescaleDB.
  The producer, processor, sink, agents and API run from the host with `npm run
  dev:*`, and there is no Dockerfile for any of them.
- **Why deferred:** local development on Windows uses the host Node directly, and
  the nine-service stack is already near the memory limit of one laptop.
- **Acceptance:** a multi-stage Dockerfile per app and a compose profile such
  that `docker compose --profile services up -d --wait` reports every service
  healthy; CI builds the images.

## 8. GDELT runtime provider

- **Missing:** `NewsProvider` has Tavily and cassette implementations only.
  GDELT DOC 2.0 was considered as a free secondary source and is recorded in
  `docs/limitations.md`, but is not wired in.
- **Why deferred:** the cassette path already gives deterministic replay, and a
  second live provider adds a failure mode without evidence that Tavily recall is
  the bottleneck.
- **Acceptance:** a `GdeltProvider` implements the same `NewsProvider` contract,
  passes the shared filter tests, and is selectable from config without changing
  the tool.

## 9. Gemini-grounded news (option)

- **Missing:** news comes from Tavily search results or frozen cassettes. Gemini's
  own Google-Search grounding is not used, so a live report's citations are
  always Tavily URLs.
- **Idea:** add a `GeminiGroundedProvider` that asks the primary model with search
  grounding enabled and keeps only the grounding metadata (URL, title, date) as
  sources, discarding the model's prose. It would share the cache, credit and
  per-investigation caps, and cost the same daily LLM budget rather than a Tavily
  credit.
- **Risk:** the grounded answer is model prose, so the citation check must accept
  only the provider-supplied URLs, not anything the model writes. The existing
  citation guard already does this.
- **Why deferred:** it needs a live key and a prompt-freeze decision before it can
  be evaluated; it is an option, not a P3 requirement.

## 10. Release packaging and presentation deliverables

- **Missing:** README screenshots, the 2-minute replay demo recording, the deck
  and the final tag. `p3` and `p3.1` are tagged.
- **Why deferred:** P4/P5 deliverables, and the tag decision is the owner's.
- **Acceptance:** `npm run eval` regenerates the committed tables, the README
  quickstart runs from a clean clone, the deck links only to measured output, and
  the release is tagged `v1.0.0`.

## 11. Pairwise correlation in `find_similar_episodes`

- **Missing:** the analogue tool's "correlation state" is the count of peers with
  a non-`Normal` tier in the same minute (assumption A28), not a Pearson
  correlation of peer returns at each candidate episode.
- **Why deferred:** a true pairwise correlation per candidate needs a second
  time-series scan per episode; the elevated-peer count is indexed and already
  matches the market analyst's cross-asset measure.
- **Acceptance:** the tool computes a windowed mean pairwise correlation at the
  anchor and at each candidate start, includes it in the distance with a
  documented weight, and a test shows two episodes with equal z/vol/volume but
  different co-movement rank differently.
