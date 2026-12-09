-- P3.6 news provider: a Postgres cache of grounded search results and a daily
-- paid-credit ledger. The cache is keyed by provider, normalised query and the
-- exact [window_start, window_end] window. Cassette entries use expires_at NULL.

CREATE TABLE IF NOT EXISTS news_cache (
  provider TEXT NOT NULL,
  query_key TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  window_end TIMESTAMPTZ NOT NULL,
  payload JSONB NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ,
  PRIMARY KEY (provider, query_key, window_start, window_end)
);

CREATE INDEX IF NOT EXISTS news_cache_expires_idx ON news_cache (expires_at);

-- Atomic daily ledger, mirroring daily_llm_cost so concurrent investigations
-- cannot overspend the configured news credit cap.
CREATE TABLE IF NOT EXISTS news_credit_usage (
  day DATE PRIMARY KEY,
  credits INTEGER NOT NULL DEFAULT 0 CHECK (credits >= 0)
);
