-- P1 domain schema: detector provenance, volatility rows, alerts and episodes.

CREATE EXTENSION IF NOT EXISTS timescaledb;

CREATE TABLE IF NOT EXISTS detector_configs (
  version TEXT PRIMARY KEY,
  params JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS volatility (
  symbol TEXT NOT NULL,
  ts TIMESTAMPTZ NOT NULL,
  open_time BIGINT NOT NULL,
  close DOUBLE PRECISION NOT NULL,
  vol_5m DOUBLE PRECISION,
  vol_15m DOUBLE PRECISION,
  vol_1h DOUBLE PRECISION,
  vol_24h DOUBLE PRECISION,
  ewma DOUBLE PRECISION,
  parkinson DOUBLE PRECISION,
  volume_ratio DOUBLE PRECISION,
  baseline_mean DOUBLE PRECISION,
  baseline_std DOUBLE PRECISION,
  z DOUBLE PRECISION,
  percentile DOUBLE PRECISION,
  tier TEXT NOT NULL CHECK (tier IN ('Normal', 'Elevated', 'High')),
  in_episode BOOLEAN NOT NULL,
  warming_up BOOLEAN NOT NULL,
  gap_minutes INTEGER NOT NULL,
  latency_ms BIGINT,
  config_version TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('live', 'replay')),
  PRIMARY KEY (symbol, ts)
);

SELECT create_hypertable('volatility', 'ts', if_not_exists => TRUE);
CREATE INDEX IF NOT EXISTS volatility_ts_idx ON volatility (ts DESC);
CREATE INDEX IF NOT EXISTS volatility_symbol_ts_idx ON volatility (symbol, ts DESC);

CREATE TABLE IF NOT EXISTS alerts (
  alert_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('open', 'escalate', 'close')),
  symbol TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('Normal', 'Elevated', 'High')),
  episode_start TIMESTAMPTZ NOT NULL,
  ts TIMESTAMPTZ NOT NULL,
  vol_15m DOUBLE PRECISION NOT NULL,
  baseline_mean DOUBLE PRECISION,
  baseline_std DOUBLE PRECISION,
  z DOUBLE PRECISION,
  reason TEXT NOT NULL,
  config_version TEXT NOT NULL,
  detector_version TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('live', 'replay')),
  PRIMARY KEY (alert_id, type)
);

CREATE INDEX IF NOT EXISTS alerts_ts_idx ON alerts (ts DESC);
CREATE INDEX IF NOT EXISTS alerts_symbol_ts_idx ON alerts (symbol, ts DESC);

CREATE TABLE IF NOT EXISTS episodes (
  alert_id TEXT PRIMARY KEY,
  symbol TEXT NOT NULL,
  tier TEXT NOT NULL CHECK (tier IN ('Normal', 'Elevated', 'High')),
  max_tier TEXT NOT NULL CHECK (max_tier IN ('Normal', 'Elevated', 'High')),
  started_at TIMESTAMPTZ NOT NULL,
  last_alert_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ,
  source TEXT NOT NULL CHECK (source IN ('live', 'replay'))
);

CREATE INDEX IF NOT EXISTS episodes_symbol_started_idx ON episodes (symbol, started_at DESC);
