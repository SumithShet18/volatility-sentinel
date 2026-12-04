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

## Open questions

| ID | Question | Needed by | Owner |
|---|---|---|---|
| Q1 | Local Docker only, or a hosted deployment for P5? | P5 | Team |
| Q2 | Which exact Gemini model is available on the project key? | P3 | Team |
| Q3 | Which public sources should be cited for each curated event window? | P4 | Team |
| Q4 | Should the repository move to an organisation, and who are the collaborator accounts? | P5 | Team |
| Q5 | Final course, mentor and team names for the deck and README | P5 | Team |
