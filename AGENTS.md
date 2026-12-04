# Working rules for coding agents

This file is the operational contract for any coding agent working in this repository. It mirrors section 12 of the project specification.

1. **One phase at a time.** Do not start a phase before the previous phase's acceptance criteria pass. Summarise what changed and how it was verified at the end of each phase.
2. **Never invent behaviour.** If a requirement is ambiguous, write the question and the assumption in `docs/decisions-open.md` and continue with the assumption.
3. **Write tests with the code.** A feature without a test is not done.
4. **No hard-coded secrets, model IDs, URLs, topic names or thresholds.** Everything configurable lives in `packages/config`.
5. **No synthetic or random data in production code paths.** Test fixtures live under `test/` or `eval/`.
6. **Do not claim a capability in code comments, UI text or docs that is not implemented and verified.**
7. **Every LLM output is schema-validated**, and every external call has a timeout and an error path.
8. **Keep modules small and typed.** No `any` without a comment explaining why.
9. **Commit in small conventional commits** (`feat(detector): ...`). One concern per commit.
10. **Do not delete or rewrite evaluation results** to make numbers look better. Report results as measured.
11. **Before declaring a phase done**, run lint, typecheck, tests and the relevant evaluation, and paste the outputs.

## Required commands

```bash
npm run lint
npm run format:check
npm run typecheck
npm run test:coverage
npm run infra:config
```

## Phase gates

- **P0:** `docker compose up -d --wait` reports Kafka and TimescaleDB healthy; CI is green.
- **P1:** live alerts flow Binance → Kafka → Timescale; detector tests and golden files pass; one replay month equals the offline backtest.
- **P2:** no synthetic data in production paths; no unbacked UI claims; API serves OpenAPI and SSE; pipeline health reads real broker and consumer lag.
- **P3:** reports validate against the schema; groundedness is enforced in code; failure-injection tests pass.
- **P4:** `npm run eval` reproduces the committed tables and figures.
- **P5:** all quality gates in the specification are green; tagged `v1.0.0`.
