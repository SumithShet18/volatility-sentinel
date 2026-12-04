# ADR-0003: The detector is a pure library

- **Status:** Accepted
- **Date:** 2026-12-04
- **Decision:** D3

## Context

The v3 detector was embedded in a stateful server cache. That makes it hard to test and impossible to prove that the live and offline paths agree.

## Decision

Implement `packages/detector` as a pure library with no I/O. It accepts ordered klines and configuration, and returns feature rows and episode events.

## Consequences

- The processor and the backtest call the same code.
- Determinism can be tested with golden files.
- State, clocks and persistence are explicit inputs rather than hidden globals.
- The package must be careful about memory and gap handling.
