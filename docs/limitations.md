# Limitations

This file records known limitations of the implementation. It is part of the
honesty requirement: nothing here is hidden in a code comment.

## News (P3.6)

- **Day-resolution dates.** Tavily returns publication dates at day resolution.
  In live mode that is harmless because nothing can postdate "now". In replay and
  evaluation mode a result whose only date is the alert day is excluded unless
  the provider supplied a time before `alert.ts`. This costs recall and keeps the
  evaluation honest.
- **Cassette coverage.** A cassette is a frozen snapshot for one labelled event
  and one asset. Replay can only see articles inside the cassette's
  `searchWindow`; an alert outside that window returns
  `available: false, reason: "no cassette covers this alert"`.
- **Empty cassettes.** `npm run news:cassettes` writes an empty cassette with
  `count: 0` when no provider key is available, the provider returns no results,
  or none of the provider results pass the news filters. The committed set has
  14 event/asset cassettes: 4 contain 12 relevant articles in total and 10 are
  empty. An empty cassette means "no relevant news evidence in this window", not
  "the fetch failed"; each records its reason. The evaluation must report the
  share of cases with evidence rather than treating an empty cassette as missing
  data.
- **Provider text encoding.** Some Tavily snippets contain mojibake or Unicode
  replacement characters from the source page. The tool strips markup and
  control characters but does not attempt to repair the provider's character
  encoding, so a report can quote a garbled fragment. The citation URL and date
  remain usable.
- **Per-investigation news budget and metrics.** The agents service creates one
  counter per investigation and shares it across every specialist run. Once
  `agents.news.maxCallsPerInvestigation` is spent the tool returns
  `available: false` with reason `per-investigation news call cap reached`. The
  service also increments the `agents_news_credits_total` and
  `agents_news_cache_hits_total` Prometheus counters.
- **Cache and ledger wiring.** The agents service injects the writable service
  connection, so Postgres cache reads/writes and the atomic daily credit ledger
  are active for live graph calls. The tool database remains SELECT-only. A
  cache outage degrades to a fresh provider call rather than a failed
  investigation.
- **No GDELT runtime provider.** GDELT DOC 2.0 was considered as a free
  secondary source but is not wired into the runtime. Replay uses cassettes
  instead. A future provider can implement `NewsProvider` without changing the
  tool contract.
- **No source invention.** The tool returns only title, URL, domain, date and a
  sanitised snippet from the provider. The citation check rejects any report
  source whose URL is not in the `grounded_news_search` output.
- **Cache writes use the service connection.** The tool database is SELECT-only,
  so the Postgres cache and credit ledger are injected from the writable service
  connection. Unit tests use in-memory implementations; the cache is
  best-effort and a cache outage degrades to a fresh provider call rather than a
  failed investigation.
