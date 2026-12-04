# ADR-0005: LangGraph orchestration behind a provider abstraction

- **Status:** Accepted
- **Date:** 2026-12-04
- **Decision:** D5

## Context

The previous agent layer hard-coded provider model names and mixed orchestration with provider-specific SDK calls. Model IDs change and providers fail.

## Decision

Keep LangGraph.js for orchestration. Put all model calls behind a provider interface with Gemini as the primary provider and OpenRouter as the fallback. Model IDs and provider selection come from configuration.

## Consequences

- Routing, state and tracing remain explicit graph concerns.
- Providers can be swapped or mocked without changing graph nodes.
- Evaluation can run with a deterministic mock provider.
- The provider adapter must normalise tool calling, structured output and usage reporting across vendors.
