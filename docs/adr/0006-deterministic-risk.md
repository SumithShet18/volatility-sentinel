# ADR-0006: The deterministic risk score is authoritative

- **Status:** Accepted
- **Date:** 2026-12-04
- **Decision:** D6

## Context

The v3 risk score was produced freely by the LLM and then clamped. That makes severity unstable and unauditable.

## Decision

Compute the base risk score deterministically from z-score, volume ratio, peer contagion and analogue severity. The LLM may adjust it by at most ±15 points and must provide a justification. The final score is `clamp(base + adjustment, 0, 100)`.

## Consequences

- The same inputs always produce the same base severity.
- LLM judgement remains visible but bounded.
- The report schema rejects a score that does not match the formula.
- Risk thresholds can be calibrated and tested.
