-- Replay klines are historical, so event-time latency can exceed the 32-bit
-- INTEGER range (for example a 2022 kline replayed today is ~1.4e11 ms).

ALTER TABLE volatility ALTER COLUMN latency_ms TYPE BIGINT;
