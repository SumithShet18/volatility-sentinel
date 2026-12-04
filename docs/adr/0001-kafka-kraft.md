# ADR-0001: Use Apache Kafka in KRaft mode

- **Status:** Accepted
- **Date:** 2026-12-04
- **Decision:** D1

## Context

The project and its assessment are built around stream processing on Kafka. The previous implementation had no Kafka and the dashboard falsely reported a Kafka connection.

## Decision

Run a real Apache Kafka broker in KRaft mode (no ZooKeeper) inside `infra/docker-compose.yml`. All services communicate through Kafka topics keyed by symbol.

## Consequences

- Evaluation requires only Docker, not a cloud account.
- The producer, processor, sink and agents share one durable transport.
- Operational complexity increases; healthchecks and one-command startup mitigate it.
- Topic creation, retention and consumer-group lag become explicit responsibilities.
