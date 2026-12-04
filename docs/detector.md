# Detector design

> Status: design fixed in P0; implementation and golden tests land in P1.

The detector is a pure library in `packages/detector`. It performs no I/O and is used by both the live processor and the offline backtest. Given the same ordered input, it must produce the same output.

## 1. Input

Closed 1-minute klines with:

- `symbol`
- `openTime` and `closeTime` (epoch milliseconds)
- `open`, `high`, `low`, `close`
- `volume` and `quoteVolume`

The detector maintains a gap-aware buffer per symbol.

## 2. Gaps

A missing minute is a gap. Returns are never computed across a gap. A window with fewer than `minValidFraction` of its expected returns returns `null` instead of a number. This prevents a volatility spike from being manufactured by a data outage.

## 3. Features

For a window of `n` one-minute log returns:

```text
r_t = ln(close_t / close_{t-1})
RV_n = sample_std(r_t, ..., r_{t-n+1})
```

Horizons: 5, 15, 60 and 1440 minutes.

**EWMA variance** uses the RiskMetrics decay:

```text
sigma2_t = lambda * sigma2_{t-1} + (1 - lambda) * r_t^2
sigma_t = sqrt(sigma2_t)
```

with `lambda = 0.94`.

**Parkinson estimator** over the last 15 candles:

```text
sigma_P = sqrt( (1 / (4 ln 2)) * mean( (ln(high/low))^2 ) )
```

**Volume ratio** is the current minute's quote volume divided by the trailing 60-minute average quote volume, excluding the current minute.

## 4. Baseline

The baseline is a rolling 24-hour distribution of 15-minute realized volatility, sampled on a **non-overlapping 15-minute grid**:

```text
baselinePoints = 24h / 15m = 96
```

Sampling every minute with overlapping windows would understate the standard deviation, so it is not used.

For a baseline sample `B` with mean `mu`:

```text
sigma_B = max( sample_std(B), minStdRatio * mu )
z = (RV_15 - mu) / sigma_B
```

`minStdRatio` is 0.10. An absolute per-asset volatility floor also applies: a window below the floor cannot be classified above Normal.

Warm-up requires at least `minBaselinePoints = 24` samples. Until then, rows are marked `warmingUp=true` and no alerts are emitted.

## 5. Tiers

| Tier | Condition |
|---|---|
| High | `z >= highZ` (default 5.0) and `RV_15 >= floor(symbol)` |
| Elevated | `z >= elevatedZ` (default 3.0) and `RV_15 >= floor(symbol)` |
| Normal | Otherwise |

## 6. Episodes

An episode opens on the first non-Normal tier when the cooldown has expired. An Elevated episode that reaches High emits one `escalate` event using the same `alertId`; it is not a new episode.

An episode closes after `z < exitZ` (default 1.5) for `exitConfirmMinutes` (default 5) consecutive minutes. A `close` event is published, then a `cooldownMinutes` (default 30) period begins.

## 7. Percentile

The reported percentile is the empirical rank of the current 15-minute volatility within the baseline sample:

```text
percentile = 100 * count(v <= RV_15) / count(B)
```

The previous `50 + z * 15` heuristic is removed.

## 8. Parameters

| Parameter | Default | Meaning |
|---|---|---|
| `baselineWindowMinutes` | 1440 | Baseline lookback |
| `baselineGridMinutes` | 15 | Non-overlapping sample spacing |
| `baselinePoints` | 96 | Samples in the window |
| `minBaselinePoints` | 24 | Warm-up requirement |
| `minValidFraction` | 0.8 | Minimum valid returns per window |
| `minStdRatio` | 0.1 | Standard-deviation floor |
| `ewmaLambda` | 0.94 | EWMA decay |
| `elevatedZ` | 3.0 | Elevated threshold |
| `highZ` | 5.0 | High threshold |
| `exitZ` | 1.5 | Episode exit threshold |
| `exitConfirmMinutes` | 5 | Exit confirmation |
| `cooldownMinutes` | 30 | Post-episode cooldown |
| `floors` | per asset | Absolute volatility floors |

All values come from `packages/config`; none are hard-coded in the detector.

## 9. Testing

- Unit tests for each estimator against hand-computed references.
- Gap tests: missing minutes, windows below the valid fraction, and no cross-gap returns.
- Baseline tests: grid sampling, std floor, warm-up behaviour.
- Episode tests: open, escalate, exit confirmation, cooldown, close event.
- Golden-file test: a fixed candle stream produces a byte-identical row and alert sequence.
