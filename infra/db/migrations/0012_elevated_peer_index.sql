-- `find_similar_episodes` needs the elevated-peer count at each candidate
-- episode. Counting peers per candidate with a correlated subquery scanned every
-- chunk once per episode and blew the tool timeout on the 2020-2022 archive.
-- The count is now one grouped pass; this partial index keeps that pass small by
-- indexing only the rows that can count as an elevated peer.
CREATE INDEX IF NOT EXISTS volatility_elevated_ts_idx
  ON volatility (ts, symbol)
  WHERE tier <> 'Normal';
