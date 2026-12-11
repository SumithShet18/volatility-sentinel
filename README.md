# Volatility Sentinel

Real-time cryptocurrency volatility detection on Apache Kafka, with an evidence-grounded multi-agent investigation layer built on LangGraph.js.

> Monitoring and anomaly detection only. This project does not predict prices and does not provide trading advice.

## Status

**Phase P0 — Foundation**, **Phase P1 — Streaming core**, **Phase P2 — API and dashboard** and **Phase P3 — Agent layer** are implemented. Evaluation and release are planned in phases P4–P5.

| Phase | Scope | Status |
|---|---|---|
| P0 | Monorepo, typed config, shared schemas, Kafka + TimescaleDB, CI | ✅ |
| P1 | Producer, pure detector, processor, sink | ✅ |
| P2 | REST + SSE API, React dashboard on real data | ✅ |
| P3 | LangGraph investigation service, tools, guardrails | ✅ |
| P4 | Detector and agent evaluation, committed results | ⏳ |
| P5 | Hardening, observability, release | ⏳ |

P1 verification evidence is recorded in [`docs/verification-p1.md`](docs/verification-p1.md); P2 evidence is in [`docs/verification-p2.md`](docs/verification-p2.md); P3 evidence is in [`docs/verification-p3.md`](docs/verification-p3.md).

## Why

Price charts show history but do not tell an operator when market conditions have become unusually turbulent, or why. Volatility Sentinel ingests Binance trades and 1-minute candles into Kafka, computes multi-horizon realized volatility, compares it with an adaptive baseline, and emits episode-level alerts. Each alert triggers an investigation that validates the anomaly, analyses market context, retrieves historical analogues, checks for news catalysts, scores risk and produces a report whose numbers trace back to tool outputs.

## Architecture

```mermaid
flowchart LR
  B[Binance WS + REST] --> P[Producer]
  P --> K[(Kafka)]
  K --> PR[Processor]
  PR --> D[Detector library]
  PR --> K
  K --> S[Sink]
  S --> T[(TimescaleDB)]
  K --> A[Agents service]
  A --> T
  A --> G[LangGraph specialists]
  G --> A
  A --> K
  K --> API[REST + SSE API]
  T --> API
  API --> W[React dashboard]
  A --> TG[Telegram]
```

Kafka topics are keyed by symbol so per-symbol ordering is preserved:

| Topic | Content | Partitions | Retention |
|---|---|---|---|
| `crypto-ticks` | Normalised trades | 3 | 24 h |
| `crypto-klines-1m` | Closed 1-minute candles | 3 | 30 d |
| `crypto-volatility` | Per-minute feature rows | 3 | 7 d |
| `crypto-alerts` | Episode alerts (open, escalate, close) | 1 | Infinite |
| `crypto-investigations` | Completed reports | 1 | Infinite |
| `*-replay` | Replay variants | As above | 1 d |
| `*.dlq` | Messages failing schema validation | 1 | 7 d |

## Quick start

Prerequisites: Node.js 22.12+, npm 10+, Docker Desktop with at least 6 GB RAM.

```bash
git clone https://github.com/SumithShet18/volatility-sentinel.git
cd volatility-sentinel
cp .env.example .env
npm install
npm run infra:up
npm run db:migrate      # apply Timescale migrations
npm run lint
npm run typecheck
npm test
```

Run the streaming services in three terminals while the infrastructure is up:

```bash
npm run start:sink       # http://localhost:3004/healthz
npm run start:processor  # http://localhost:3003/healthz
npm run start:producer   # http://localhost:3002/healthz
npm run start:agents     # http://localhost:3005/healthz
```

Each service exposes Prometheus metrics at `/metrics`. Kafka is exposed on `localhost:9092`; TimescaleDB on `localhost:5432` with database `volsentry`.

The agents service consumes `crypto-alerts`, runs one investigation per alert and
writes the report to TimescaleDB before publishing it to `crypto-investigations`.
It needs the writable URL and the SELECT-only tool URL:

```bash
npm run db:readonly-role   # creates the read-only role used by the agent tools
npm run start:agents
```

Manual investigations are queued through the admin API and picked up by the same
service:

```bash
curl -X POST http://localhost:3001/api/admin/investigations \
  -H "Authorization: Bearer $ADMIN_API_TOKEN" \
  -H 'content-type: application/json' \
  -d '{"alertId":"<stored alert id>","requestedBy":"operator"}'
```

### API and dashboard

The web app is served by the API, so one command starts the whole stack:

```bash
npm start               # build the web app, then start producer, processor, sink, agents and API
# open http://localhost:3001
```

`npm start -- --no-build` skips the rebuild. The app has six plain-URL pages:
Overview, Investigations (and the Case File at `/investigations/:id`), Live
Market, Replay Lab and Evidence (both hidden until the backend features exist),
and How it works. Screenshots of every page in both themes are in
[`docs/screenshots`](docs/screenshots); the usability protocol and its current
status are in [`docs/usability-notes.md`](docs/usability-notes.md).

For dashboard development with hot reload, run `npm run dev:web` in another terminal; Vite proxies `/api`, `/healthz` and `/openapi.json` to port 3001.

| Endpoint | Purpose |
|---|---|
| `GET /healthz`, `GET /readyz`, `GET /metrics` | Liveness, readiness and Prometheus metrics |
| `GET /api/config` | Public app, symbol and detector configuration |
| `GET /api/live` | Latest detector row and open alerts per symbol |
| `GET /api/volatility` | Persisted volatility rows with optional bucket and filters |
| `GET /api/candles` | Stored 1-minute candles (`live`, `replay` or `archive`) |
| `GET /api/alerts`, `GET /api/episodes` | Persisted episode events and summaries |
| `GET /api/investigations`, `GET /api/investigations/:id` | Stored agent reports |
| `GET /api/thresholds` | Current detector thresholds and proposals |
| `GET /api/pipeline` | Broker status, consumer lag, service health and freshness |
| `GET /api/stream` | SSE channels: `volatility`, `alerts`, `investigations` |
| `POST /api/admin/investigations` | Queue a manual investigation for a stored alert (202) |
| `POST /api/admin/...` | Bearer-token routes; the P4 replay action still returns 501 |
| `GET /openapi.json`, `GET /docs` | OpenAPI document and rendered reference |

Historical pages need archived candles. Import the public Binance Vision monthly CSVs without an API key:

```bash
npx tsx apps/sink/src/import-candles.ts --dir="C:\path\to\raw_data" --from=2026-10-01 --to=2026-10-31
```

The importer normalises microsecond epochs from the archive, preserves gaps and writes with `source='archive'`. Check `GET /api/pipeline` for the resulting candle counts.

### Replay and offline equivalence

The replay producer downloads closed candles and runs the detector offline, writing the expected alert sequence to `.cache/replay-expected.json`. Adding `--publish` also sends the same candles to `crypto-klines-1m-replay`:

```bash
# Offline backtest for one month
npm run replay -w @volsentry/producer -- --from=2022-06-01T00:00:00Z --to=2022-07-01T00:00:00Z "--symbols=BTCUSDT,ETHUSDT,SOLUSDT"

# Same month through Kafka (quote the symbol list on PowerShell)
npm run replay -w @volsentry/producer -- --from=2022-06-01T00:00:00Z --to=2022-07-01T00:00:00Z "--symbols=BTCUSDT,ETHUSDT,SOLUSDT" --publish

# Consume the replay topics into a separate database
$env:REPLAY_MODE='true'
$env:DATABASE_URL='postgres://volsentry:volsentry_dev@localhost:5432/volsentry_replay'
npm run start:processor
npm run start:sink

# Compare persisted alerts with the offline result
npm run verify-replay
```

Replay writes to the same tables with `source = 'replay'`; point `DATABASE_URL` at a separate database or clear the tables first ([decision A7](docs/decisions-open.md)).

```bash
npm run infra:logs     # follow infrastructure logs
npm run infra:down     # stop containers
```

## Repository layout

```text
apps/                  producer, processor, sink, agents, api, web
packages/
  config/              typed YAML + environment configuration
  schemas/             zod contracts for events, alerts and reports
  detector/            pure detection library
  messaging/           topic plan, DLQ envelopes and backoff helpers
  agents-core/         graph, tools, guardrails (P3)
research/              Python EDA and GARCH baseline (P4)
eval/                  backtest and agent evaluation (P4)
infra/                 docker-compose, migrations, Grafana
docs/                  architecture, detector, agents, evaluation, ADRs
```

## Configuration

All non-secret configuration lives in [`config/default.yaml`](config/default.yaml). Secrets are read from the environment only.

| Variable | Required | Purpose |
|---|---|---|
| `KAFKA_BROKERS` | No | Override Kafka bootstrap servers |
| `BINANCE_REST_URL` | No | Override the REST kline endpoint |
| `BINANCE_WS_URLS` | No | Comma-separated WebSocket endpoints for fallback |
| `DATABASE_URL` | No | Override the local Timescale connection string |
| `GEMINI_API_KEY` | P3 | Primary LLM provider |
| `OPENROUTER_API_KEY` | P3 | Fallback LLM provider |
| `TAVILY_API_KEY` | P3 | Grounded news search |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` | P3 | High-risk report delivery |
| `ADMIN_API_TOKEN` | P2 | Bearer token for admin endpoints |
| `LLM_DAILY_BUDGET_USD` | P3 | Daily LLM spend cap |

Copy [`.env.example`](.env.example) to `.env`. Never commit `.env`.

## Quality gates

```bash
npm run lint            # ESLint
npm run format:check    # Prettier
npm run typecheck       # tsc --noEmit
npm run test:coverage   # Vitest + v8 coverage (80% on packages)
npm run ci              # all of the above
```

## Design decisions

The nine architecture decisions (D1–D9) are recorded in [`docs/adr/`](docs/adr/). Open assumptions and their resolutions are in [`docs/decisions-open.md`](docs/decisions-open.md).

## Limitations

- Three assets on one exchange; not a market-wide volatility measure.
- Descriptive, not predictive. No trading signals, execution or advice.
- Evaluation ground truth is curated and therefore contestable; results will be reported as measured.
- LLM output varies between runs; groundedness and schema checks bound the damage but do not remove variability.
- News coverage depends on the configured search provider and is reported as unavailable when absent.

## License

MIT. See [LICENSE](LICENSE).
