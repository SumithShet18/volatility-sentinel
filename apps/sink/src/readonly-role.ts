import type { Pool } from 'pg';

export interface ReadOnlyRoleOptions {
  role: string;
  password: string;
}

const ROLE_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;

/**
 * Creates or rotates a SELECT-only login role for the tool pool.
 *
 * Every identifier is validated, and the DDL is assembled by Postgres itself
 * with `format('%I', ...)` / `format('%L', ...)` so the password is never
 * interpolated by string concatenation.
 */
export async function ensureReadOnlyRole(
  pool: Pool,
  options: ReadOnlyRoleOptions,
): Promise<string> {
  const { role, password } = options;
  if (!ROLE_PATTERN.test(role)) {
    throw new Error(`invalid role name: ${role}`);
  }
  if (password.length === 0) {
    throw new Error('a password is required for the read-only role');
  }

  const exists = await pool.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [role]);
  const statement = exists.rowCount
    ? `SELECT format('ALTER ROLE %I LOGIN PASSWORD %L', $1::text, $2::text) AS sql`
    : `SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', $1::text, $2::text) AS sql`;
  const ddl = await pool.query<{ sql: string }>(statement, [role, password]);
  const sql = ddl.rows[0]?.sql;
  if (!sql) throw new Error('failed to build the role DDL');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(sql);
    const readOnly = await client.query<{ sql: string }>(
      `SELECT format('ALTER ROLE %I SET default_transaction_read_only = on', $1::text) AS sql`,
      [role],
    );
    await client.query(readOnly.rows[0]!.sql);
    const grant = await client.query<{ sql: string }>(
      `SELECT format('GRANT USAGE ON SCHEMA public TO %I', $1::text) AS sql`,
      [role],
    );
    await client.query(grant.rows[0]!.sql);
    const tables = await client.query<{ sql: string }>(
      `SELECT format('GRANT SELECT ON ALL TABLES IN SCHEMA public TO %I', $1::text) AS sql`,
      [role],
    );
    await client.query(tables.rows[0]!.sql);
    const defaults = await client.query<{ sql: string }>(
      `SELECT format(
         'ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO %I', $1::text
       ) AS sql`,
      [role],
    );
    await client.query(defaults.rows[0]!.sql);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  return role;
}
