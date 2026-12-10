-- Live investigation progress events.
--
-- The agents service writes one row per progress event while a run is in
-- flight. The API reads these rows for the Case File timeline and for the
-- list of investigations that are still running, and streams them to the
-- browser over SSE.
--
-- `event_id` is a global sequence so the SSE stream can carry a resume
-- cursor. `seq` is the per-investigation order, which is what the timeline
-- shows.

CREATE TABLE IF NOT EXISTS investigation_events (
  event_id BIGSERIAL PRIMARY KEY,
  investigation_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'plan_created',
    'node_started',
    'node_finished',
    'tool_called',
    'handoff',
    'route_decision',
    'verifier_result',
    'completed',
    'failed'
  )),
  node TEXT,
  summary TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  ts TIMESTAMPTZ NOT NULL,
  UNIQUE (investigation_id, seq)
);

CREATE INDEX IF NOT EXISTS investigation_events_investigation_idx
  ON investigation_events (investigation_id, seq);

CREATE INDEX IF NOT EXISTS investigation_events_ts_idx
  ON investigation_events (ts DESC);

-- The per-investigation counter that hands out `seq`. One upsert allocates
-- the next number atomically, so parallel specialists cannot claim the same
-- sequence number.
CREATE TABLE IF NOT EXISTS investigation_event_counters (
  investigation_id TEXT PRIMARY KEY,
  next_seq INTEGER NOT NULL DEFAULT 0
);
