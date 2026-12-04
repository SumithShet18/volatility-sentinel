# ADR-0009: Groundedness is enforced in code

- **Status:** Accepted
- **Date:** 2026-12-04
- **Decision:** D9

## Context

Prompting an LLM to "only use the data" is not a guarantee. The credibility of the investigation layer depends on every number tracing to a tool output.

## Decision

Post-process every agent finding: extract numeric claims, compare them with that agent's tool outputs within an explicit tolerance, and fail or degrade the node when a claim is ungrounded. Store the groundedness score in the report. Apply the same rule to citations.

## Consequences

- Reports can be audited mechanically.
- Some valid paraphrases may be rejected; tolerance rules must be documented and tested.
- The report schema includes groundedness fields.
- Evaluation measures groundedness as a first-class metric.
