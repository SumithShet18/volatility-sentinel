-- P2 read model: closed candles, threshold proposals and investigation reports.

CREATE TABLE IF NOT EXISTS candles (
  symbol TEXT NOT NULL,
  ts TIMESTAMPTZ NOT NULL,
  open_time BIGINT NOT NULL,
  close_time BIGINT NOT NULL,
  open DOUBLE PRECISION NOT NULL,
  high DOUBLE PRECISION NOT NULL,
  low DOUBLE PRECISION NOT NULL,
  close DOUBLE PRECISION NOT NULL,
  volume DOUBLE PRECISION NOT NULL,
  quote_volume DOUBLE PRECISION NOT NULL,
  trades INTEGER NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('live', 'replay', 'archive')),
  PRIMARY KEY (symbol, ts)
);

SELECT create_hypertable('candles', 'ts', if_not_exists => TRUE);
CREATE INDEX IF NOT EXISTS candles_symbol_ts_idx ON candles (symbol, ts DESC);

CREATE TABLE IF NOT EXISTS threshold_proposals (
  id TEXT PRIMARY KEY,
  investigation_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  base_config_version TEXT NOT NULL,
  proposed JSONB NOT NULL,
  rationale TEXT NOT NULL,
  evidence JSONB NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_at TIMESTAMPTZ,
  decided_by TEXT
);

CREATE INDEX IF NOT EXISTS threshold_proposals_status_idx
  ON threshold_proposals (status, created_at DESC);

CREATE TABLE IF NOT EXISTS investigations (
  investigation_id TEXT PRIMARY KEY,
  alert_id TEXT NOT NULL,
  symbol TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL,
  risk_level TEXT NOT NULL,
  risk_score INTEGER NOT NULL CHECK (risk_score BETWEEN 0 AND 100),
  headline TEXT NOT NULL,
  report JSONB NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('live', 'replay')),
  inserted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS investigations_symbol_created_idx
  ON investigations (symbol, created_at DESC);
CREATE INDEX IF NOT EXISTS investigations_alert_idx ON investigations (alert_id);
