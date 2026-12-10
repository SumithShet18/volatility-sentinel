-- An archived alert can also be investigated: the operator can request a manual
-- replay of any alert the archive page shows. The investigation and its request
-- must keep the alert's provenance instead of pretending it was live or replay.
ALTER TABLE investigations DROP CONSTRAINT IF EXISTS investigations_source_check;
ALTER TABLE investigations
  ADD CONSTRAINT investigations_source_check
  CHECK (source IN ('live', 'replay', 'archive'));

ALTER TABLE investigation_requests DROP CONSTRAINT IF EXISTS investigation_requests_source_check;
ALTER TABLE investigation_requests
  ADD CONSTRAINT investigation_requests_source_check
  CHECK (source IN ('live', 'replay', 'archive'));
