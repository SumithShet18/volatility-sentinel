# Architecture

> Status: P0, P1 and P2 implemented. P3–P5 are specified but not yet built. This document describes the target system and marks what exists today.

## 1. Purpose

Volatility Sentinel detects unusually turbulent market conditions in BTCUSDT, ETHUSDT and SOLUSDT, and explains each episode with evidence. It is a monitoring and anomaly-detection system. It does not predict prices, generate trading signals or execute orders.

## 2. Components

| Component | Responsibility | Phase |
|---|---|---|
| `apps/producer` | Binance WebSocket ingestion, REST backfill, normalisation, DLQ | P1 |
| `packages/detector` | Pure feature, baseline, tier and episode logic | P1 |
| `apps/processor` | Kafka consumer, detector state per symbol, volatility and alert topics | P1 |
| `apps/sink` | Idempotent Kafka → TimescaleDB writes | P1 |
| `apps/agents` | Alert consumer, manual-request worker, investigation runner, Telegram delivery | P3 ✅ |
| `packages/agents-core` | LangGraph graph, tools, routing, guardrails, provider abstraction | P3 |
| `apps/api` | REST, SSE, OpenAPI, admin endpoints, real health and lag | P2 ✅ |
| `apps/web` | React dashboard on persisted data and SSE | P2 ✅ |
| `packages/config` | Typed YAML + environment configuration | P0 ✅ |
| `packages/schemas` | zod contracts shared by every service | P0 ✅ |
| `packages/messaging` | Topic plan, DLQ envelopes, backoff | P1 ✅ |
| `research/` | Python EDA and GARCH baseline | P4 |
| `eval/` | Detector backtest, streaming equality, agent evaluation | P4 |
| `infra/` | Compose stack, Timescale migrations, Grafana | P0 ✅ / P5 |

## 3. Data flow

```text
Binance WS ──► producer ──► Kafka ─┬─► processor (detector) ──► crypto-volatility ─┐
(trades+klines)               │    │                         └─► crypto-alerts ───┤
REST backfill ────────────────┘    └─► sink ──► TimescaleDB ◄──────────────────────┤
                                                     ▲                              │
                               alert consumer ───────┴─► agents (LangGraph) ──► reports
                                                              │                       │
                                                              ▼                       ▼
                                                    Telegram / webhook        API (REST + SSE) ──► web
```

Every Kafka message is keyed by symbol, preserving per-symbol ordering. Every message is validated against `packages/schemas`; failures go to the topic's `.dlq` with the error and raw payload.

## 4. Topics

| Topic | Key | Partitions | Retention | Producer | Consumers |
|---|---|---|---|---|---|
| `crypto-ticks` | symbol | 3 | 24 h | producer | sink, API (optional) |
| `crypto-klines-1m` | symbol | 3 | 30 d | producer | processor, sink |
| `crypto-volatility` | symbol | 3 | 7 d | processor | sink, API |
| `crypto-alerts` | symbol | 1 | Infinite | processor | agents, sink, API |
| `crypto-investigations` | alert ID | 1 | Infinite | agents | sink, API |
| `*-replay` | symbol | As above | 1 d | replay tool | processor, agents |
| `*.dlq` | source symbol | 1 | 7 d | any service | operators |

Topic names are configuration, not constants. The replay suffix and DLQ suffix live in `config/default.yaml`.

## 5. Delivery semantics

- At-least-once delivery.
- Manual offset commits after a successful publish or database write.
- Sink writes are idempotent upserts keyed by `(symbol, ts)` for volatility rows and `(alert_id, type)` for alerts.
- Every service validates input with zod before processing.
- Reconnects use exponential backoff with jitter.
- Graceful shutdown stops polling, drains in-flight work and commits offsets.

## 6. Storage (P1)

TimescaleDB is the only durable store. Firebase is removed.

| Table | Key | Purpose |
|---|---|---|
| `detector_configs` | `version` | Versioned detector parameters and provenance |
| `volatility` | `(symbol, ts)` | Per-minute feature rows, hypertable |
| `alerts` | `(alert_id, type)` | Open, escalate and close events |
| `episodes` | `alert_id` | Episode lifecycle summary |
| `investigations` | `id` | Full report JSON plus indexed fields |
| `agent_traces` | `(investigation_id, seq)` | Node and tool trace |
| `threshold_proposals` | `id` | Pending, approved and rejected proposals |
| `historical_episodes` | `episode_id` | Archive features for analogue retrieval |

## 7. Configuration and secrets

All non-secret configuration is in [`config/default.yaml`](../config/default.yaml) and validated by `packages/config`. Secrets are read only from the environment and are never committed. The loader rejects an invalid configuration at startup rather than falling back silently.

## 8. Reliability and observability (planned P5)

- Structured JSON logs with correlation IDs.
- Prometheus metrics: consumer lag, throughput, detector latency, LLM latency, tokens, cost, degraded rate.
- `/healthz` and `/readyz` on every service.
- DLQs for every consumed topic.
- Grafana dashboard committed under `infra/`.

## 9. Decisions

Architecture decisions D1–D9 are recorded individually in [`docs/adr/`](adr/). Open assumptions are tracked in [`docs/decisions-open.md`](decisions-open.md).
