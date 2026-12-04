# P1 verification — streaming core

- **Date:** 2026-12-04
- **Scope:** producer, detector, processor, sink, Timescale schema, replay equivalence
- **Environment:** Node 22.14 on Windows, Docker Desktop, Kafka 3.9.1 (KRaft), TimescaleDB 2.17.2-pg16

## Quality gates

```text
npm ci                 added 240 packages, 0 vulnerabilities
npm run lint           clean
npm run format:check   all matched files use Prettier code style
npm run typecheck      clean
npm test               10 files, 88 tests passed
npm run test:coverage  statements 94.29% | branches 87.79% | functions 93.93% | lines 95.88%
npm run infra:config   compose config resolves
```

Coverage is measured on `packages/`; the apps are typechecked and unit-tested but not coverage-gated.

## Live pipeline

Three services ran against the local broker and database: producer on `:3002`, processor on `:3003`, sink on `:3004`.

- Startup backfill published 1,560 minutes per symbol from the Binance REST API.
- The WebSocket endpoint rotated through `stream.binance.com` and `data-stream.binance.vision` during DNS failures and ECONNRESET events; reconnects recovered automatically and missing candles were filled from REST.
- Every symbol reached a mature 96-point baseline (`warmingUp: false`) after backfill.
- Persisted rows (single run, before restart): 1,604 per symbol, `2026-12-03 14:27:59Z` → `2026-12-04 17:10:59Z`.
- Metrics and health endpoints responded for all three services.

**Live alerts observed:** 0. BTC, ETH and SOL stayed below the Elevated threshold for the whole observation window, so no episode opened. Alert generation and persistence were exercised through the replay run below, which uses the same processor and sink code paths.

## Replay equivalence (one month, three symbols)

June 2022 was replayed through Kafka into a separate database (`volsentry_replay`).

```text
offline detector   129,603 klines (43,201 per symbol)
                   432 alerts
replay pipeline    129,603 volatility rows
                   432 alert rows
                   206 episode rows
verify-replay      expected 432 | actual 432 | match true
```

`apps/sink/src/verify-replay.ts` compares every alert field (id, symbol, type, tier, episode start, timestamp and z-score) in timestamp order; the comparison returned `match: true`. A shorter 5-day BTCUSDT run also matched: 32 expected and 32 persisted alerts.

## Notes and limitations

- Replay consumes `*-replay` topics and writes to the same table shapes with `source = 'replay'`; it was run against a separate database ([decision A7](decisions-open.md)).
- Replay event-time latency can exceed 32-bit integers; `latency_ms` is `BIGINT` (migration `0003_latency_bigint.sql`).
- Kafka topic creation is idempotent: services list existing topics and create only what is missing.
- Sink writes volatility rows in batches and commits offsets after each batch; alerts are written per batch inside a transaction with episode upserts.
