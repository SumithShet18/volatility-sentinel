-- P3.4: a handoff deeper than two is refused but still recorded as evidence.
-- Execution stays capped in code; this only widens the stored request depth so a
-- refusal has a row instead of disappearing.

ALTER TABLE handoffs DROP CONSTRAINT IF EXISTS handoffs_depth_check;
ALTER TABLE handoffs
  ADD CONSTRAINT handoffs_depth_check CHECK (depth BETWEEN 1 AND 3);
