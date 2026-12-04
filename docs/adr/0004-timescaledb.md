# ADR-0004: TimescaleDB replaces Firebase

- **Status:** Accepted
- **Date:** 2026-12-04
- **Decision:** D4

## Context

The specification calls for a time-series database. The previous project committed Firebase configuration, Firestore rules and an open-API/Firestore split, which makes evaluation depend on a cloud account.

## Decision

Use TimescaleDB (PostgreSQL) for volatility rows, alerts, episodes, investigations and agent traces. Remove Firebase configuration, authentication and persistence.

## Consequences

- `docker compose up` is sufficient for any evaluator.
- Time-series queries and retention policies are native.
- Authentication becomes an explicit API concern rather than a Firebase side effect.
- Database migrations must be maintained and tested.
