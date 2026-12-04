# ADR-0002: TypeScript monorepo, Python only for research

- **Status:** Accepted
- **Date:** 2026-12-04
- **Decision:** D2

## Context

The detector must be identical in live processing and offline evaluation. Two implementations in different languages would drift. The existing code is already TypeScript.

## Decision

Use an npm-workspaces monorepo with TypeScript end to end. Python is confined to `research/` for exploratory analysis and the GARCH baseline.

## Consequences

- One detector implementation is shared by the processor and the backtest.
- Shared zod schemas and types cross service boundaries.
- Python GARCH output must be exported as data for comparison rather than embedded in the runtime.
- The build and test toolchain is unified under npm.
