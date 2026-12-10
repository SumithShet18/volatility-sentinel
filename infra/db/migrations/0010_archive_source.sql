-- The analogue index rebuilds detector output from the historical archive, so
-- the three detector tables must accept a third source. Existing rows keep
-- their source; the constraint is widened, not rewritten.

ALTER TABLE volatility DROP CONSTRAINT IF EXISTS volatility_source_check;
ALTER TABLE volatility
  ADD CONSTRAINT volatility_source_check CHECK (source IN ('live', 'replay', 'archive'));

ALTER TABLE episodes DROP CONSTRAINT IF EXISTS episodes_source_check;
ALTER TABLE episodes
  ADD CONSTRAINT episodes_source_check CHECK (source IN ('live', 'replay', 'archive'));

ALTER TABLE alerts DROP CONSTRAINT IF EXISTS alerts_source_check;
ALTER TABLE alerts
  ADD CONSTRAINT alerts_source_check CHECK (source IN ('live', 'replay', 'archive'));
