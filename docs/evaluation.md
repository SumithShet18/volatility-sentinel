# Evaluation design

> Status: specified in P0; executed in P4. Results will be committed under `eval/results/`.

Evaluation separates this project from a dashboard demo. It must be reproducible with one command (`npm run eval`) and reported as measured, including mediocre results.

## 1. Data

- Binance spot 1-minute klines for BTCUSDT, ETHUSDT and SOLUSDT.
- 2020-01-01 to 2022-12-31; SOL starts at its listing date.
- Monthly archives from `data.binance.vision`, verified against `.CHECKSUM`.
- Imported into TimescaleDB `candles` with `source='archive'` by `apps/sink/src/import-candles.ts --layout=monthly`. The SHA-256, byte size, row count and full-file range of every imported file are pinned in `archive_files` and in `infra/archive/binance-1m-2020-2022.manifest.json`. P4 will export Parquet under the git-ignored `data/` directory from the same pinned files; see assumption A11.
- Gaps are preserved as gaps: the importer inserts only CSV rows and never fills or interpolates minutes.

## 2. Ground truth

**A. Curated events.** Positive windows:

- 2020-03-10 to 2020-03-15
- 2021-05-17 to 2021-05-22
- 2022-05-07 to 2022-05-14
- 2022-11-06 to 2022-11-14

Negative control: 2022-12-19 to 2022-12-23. Each window needs a cited source before it is used in results.

**B. Forward-looking proxy label (evaluation only; never used by the detector).** A minute is positive when realized volatility over the following 60 minutes exceeds the 99th percentile of its trailing 30-day distribution.

## 3. Detector metrics

- Episode-level precision, recall and F1.
- Detection delay: minutes from episode onset to the first alert.
- False alerts per week on calm periods.
- Alerts per month.

## 4. Baselines

1. The deck prototype: 15-minute standard deviation versus a 24-hour baseline, `z > 3`, 30-minute cooldown.
2. EWMA with a fixed multiple.
3. Rolling-quantile threshold.
4. GARCH(1,1) conditional volatility threshold from `research/`.

## 5. Ablations and sensitivity

Ablations: standard-deviation floor on/off, absolute floor on/off, hysteresis on/off, overlapping versus grid baseline sampling.

Sensitivity: sweep `elevatedZ`, `highZ` and `cooldownMinutes`; report a precision-recall curve and justify the chosen operating point.

## 6. Streaming correctness

Replay one month through Kafka and assert that the alert set equals the offline backtest on the same candles. Report throughput and end-to-end p50, p95 and p99 latency.

## 7. Agent evaluation

- Golden set of at least 20 replayed alerts across assets and tiers.
- Tool outputs frozen as cassettes so runs are deterministic and cheap.
- Deterministic checks: schema validity, groundedness, citation validity, route correctness, degraded rate, latency, tokens and cost.
- Quality rubric via LLM-as-judge, plus a 10-case human spot check recorded in `eval/results/human_review.md`.
- Ablation: the full graph versus a single-prompt baseline on the same data.
- Failure injection: provider down, malformed JSON, tool timeout, empty news, budget exceeded.

## 8. Reproducibility

Pinned dependencies, pinned data manifest, seeded runs, and committed outputs. A reviewer must be able to reproduce the tables and figures in `docs/evaluation.md`.

## 9. Status

No evaluation numbers are claimed yet. The first results will be added in P4 with the exact command and commit hash used to produce them.
