-- P3 agent layer: plans, detailed traces, handoffs, LLM accounting and
-- manual investigation requests. Reports continue to live in `investigations`.
--
-- LangGraph checkpoint tables are created by PostgresSaver.setup(), not here;
-- they are framework-owned and are verified by the integration suite.

CREATE TABLE IF NOT EXISTS agent_plans (
  plan_id TEXT PRIMARY KEY,
  investigation_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  revision INTEGER NOT NULL CHECK (revision BETWEEN 0 AND 1),
  selected_by TEXT NOT NULL CHECK (selected_by IN ('policy', 'supervisor', 'revision')),
  goals JSONB NOT NULL,
  specialists JSONB NOT NULL,
  rationale TEXT NOT NULL,
  policy_version TEXT NOT NULL,
  UNIQUE (investigation_id, revision)
);

CREATE INDEX IF NOT EXISTS agent_plans_investigation_idx
  ON agent_plans (investigation_id, revision DESC);

CREATE TABLE IF NOT EXISTS agent_traces (
  trace_id TEXT PRIMARY KEY,
  investigation_id TEXT NOT NULL,
  agent TEXT NOT NULL,
  node TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  duration_ms INTEGER NOT NULL CHECK (duration_ms >= 0),
  status TEXT NOT NULL CHECK (status IN ('completed', 'skipped', 'degraded', 'failed')),
  tool_calls JSONB NOT NULL,
  llm_calls INTEGER NOT NULL CHECK (llm_calls >= 0),
  input_tokens INTEGER NOT NULL CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL CHECK (output_tokens >= 0),
  cost_usd NUMERIC(14, 8) NOT NULL CHECK (cost_usd >= 0),
  degraded BOOLEAN NOT NULL DEFAULT false,
  provider TEXT,
  model TEXT,
  error TEXT
);

CREATE INDEX IF NOT EXISTS agent_traces_investigation_started_idx
  ON agent_traces (investigation_id, started_at);

CREATE TABLE IF NOT EXISTS handoffs (
  handoff_id TEXT PRIMARY KEY,
  investigation_id TEXT NOT NULL,
  from_agent TEXT NOT NULL,
  to_agent TEXT NOT NULL,
  reason TEXT NOT NULL,
  depth INTEGER NOT NULL CHECK (depth BETWEEN 1 AND 2),
  status TEXT NOT NULL CHECK (status IN ('requested', 'accepted', 'completed', 'rejected')),
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (from_agent <> to_agent)
);

CREATE INDEX IF NOT EXISTS handoffs_investigation_idx
  ON handoffs (investigation_id, created_at);

CREATE TABLE IF NOT EXISTS llm_usage (
  call_id TEXT PRIMARY KEY,
  investigation_id TEXT NOT NULL,
  node TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL CHECK (input_tokens >= 0),
  output_tokens INTEGER NOT NULL CHECK (output_tokens >= 0),
  cost_usd NUMERIC(14, 8) NOT NULL CHECK (cost_usd >= 0),
  latency_ms INTEGER NOT NULL CHECK (latency_ms >= 0),
  created_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS llm_usage_created_idx ON llm_usage (created_at DESC);

-- Atomic daily ledger. A single upsert reserves budget only while the new total
-- stays under the cap, so concurrent investigations cannot overspend silently.
CREATE TABLE IF NOT EXISTS daily_llm_cost (
  day DATE PRIMARY KEY,
  cost_usd NUMERIC(14, 8) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0)
);

CREATE TABLE IF NOT EXISTS investigation_requests (
  request_id TEXT PRIMARY KEY,
  alert_id TEXT NOT NULL,
  alert_type TEXT NOT NULL CHECK (alert_type IN ('open', 'escalate', 'close')),
  symbol TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  requested_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed')),
  error TEXT,
  source TEXT NOT NULL CHECK (source IN ('live', 'replay'))
);

CREATE INDEX IF NOT EXISTS investigation_requests_status_idx
  ON investigation_requests (status, requested_at DESC);
