# ADR-0007: No ungrounded news

- **Status:** Accepted
- **Date:** 2026-12-04
- **Decision:** D7

## Context

LLM web search can produce plausible catalysts without real sources. The fallback provider cannot search reliably. The v3 news prompt used "today" rather than the alert timestamp.

## Decision

Run the News Intelligence agent only when a grounded search tool is configured. Query using the alert timestamp (`as_of`) and a bounded window. Accept sources only from the search tool's metadata. If no grounded provider is available, report "news unavailable" and continue.

## Consequences

- No hallucinated catalysts in reports.
- News coverage depends on the configured provider and is stated honestly.
- The evaluation must include an empty-news and no-provider case.
