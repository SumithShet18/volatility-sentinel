-- Archive provenance: one row per Binance Vision 1m kline file that was
-- imported into `candles`. The SHA-256 hash pins the exact file version, so a
-- replay or evaluation can prove which bytes produced the stored candles.
CREATE TABLE IF NOT EXISTS archive_files (
  file_sha256 TEXT PRIMARY KEY,
  file_name TEXT NOT NULL,
  symbol TEXT NOT NULL,
  bytes BIGINT NOT NULL CHECK (bytes >= 0),
  row_count INTEGER NOT NULL CHECK (row_count >= 0),
  first_open_time TIMESTAMPTZ NOT NULL,
  last_close_time TIMESTAMPTZ NOT NULL,
  imported_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS archive_files_symbol_idx
  ON archive_files (symbol, first_open_time);
