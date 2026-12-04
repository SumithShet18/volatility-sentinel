# ADR-0008: Threshold changes are proposals, never automatic

- **Status:** Accepted
- **Date:** 2026-12-04
- **Decision:** D8

## Context

A feedback loop that lets an LLM silently tune detector thresholds can degrade detection without accountability.

## Decision

Store every threshold recommendation as a proposal with rationale and evidence. Applying a proposal is an explicit admin action that writes a new versioned detector configuration. Alerts record the configuration version that produced them.

## Consequences

- A human gate exists between analysis and behaviour change.
- Every applied change is auditable and reversible.
- The demo can show approve and reject paths.
- Proposal volume must be controlled by the agent budgets.
