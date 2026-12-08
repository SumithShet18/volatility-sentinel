-- P3.4 read-only role used by the deterministic tool pool.
--
-- The role itself is created by `npm run db:readonly-role` because it needs a
-- password supplied at deploy time. This migration grants SELECT on everything
-- that already exists (and on future tables created by this role) when the
-- canonical role is present, so a fresh database and an existing one converge.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'volsentry_readonly') THEN
    EXECUTE 'ALTER ROLE volsentry_readonly SET default_transaction_read_only = on';
    EXECUTE 'GRANT USAGE ON SCHEMA public TO volsentry_readonly';
    EXECUTE 'GRANT SELECT ON ALL TABLES IN SCHEMA public TO volsentry_readonly';
    EXECUTE 'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO volsentry_readonly';
  END IF;
END
$$;
