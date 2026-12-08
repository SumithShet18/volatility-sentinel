import { Pool } from 'pg';
import type { Queryable } from '../usage.js';

export interface ToolDatabaseOptions {
  /** Must point at the SELECT-only role, never the application role. */
  connectionString: string;
  statementTimeoutMs: number;
  applicationName?: string;
  maxConnections?: number;
}

/**
 * The read-only handle tool code is allowed to use. `verify()` fails closed if
 * the connection is not both read-only and bounded by a statement timeout.
 */
export interface ToolDatabase extends Queryable {
  verify(): Promise<void>;
  close(): Promise<void>;
}

export class ToolDatabaseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolDatabaseError';
  }
}

function startupOptions(statementTimeoutMs: number): string {
  return [
    `-c statement_timeout=${statementTimeoutMs}`,
    `-c idle_in_transaction_session_timeout=${statementTimeoutMs}`,
    '-c default_transaction_read_only=on',
  ].join(' ');
}

/**
 * Builds the pool used by deterministic tools. Three layers keep it read-only:
 * the connection role only has SELECT grants (see `db:readonly-role`), every
 * session starts with `default_transaction_read_only=on`, and `verify()` refuses
 * to hand the pool over unless both the timeout and the read-only flag are set.
 */
export function createToolDatabase(options: ToolDatabaseOptions): ToolDatabase {
  if (!Number.isInteger(options.statementTimeoutMs) || options.statementTimeoutMs <= 0) {
    throw new ToolDatabaseError('statementTimeoutMs must be a positive integer');
  }

  const pool = new Pool({
    connectionString: options.connectionString,
    application_name: options.applicationName ?? 'volsentry-tools',
    options: startupOptions(options.statementTimeoutMs),
    max: options.maxConnections ?? 4,
  });

  return {
    async query<T = Record<string, unknown>>(text: string, values?: readonly unknown[]) {
      const result = await pool.query(text, values as unknown[] | undefined);
      return { rows: result.rows as T[] };
    },

    async verify() {
      const session = await pool.query<{ read_only: string; statement_timeout: string }>(
        `SELECT current_setting('transaction_read_only') AS read_only,
                current_setting('statement_timeout') AS statement_timeout`,
      );
      const row = session.rows[0];
      if (row?.read_only !== 'on') {
        throw new ToolDatabaseError('tool database session is not read-only');
      }
      if (row.statement_timeout !== `${options.statementTimeoutMs}ms`) {
        throw new ToolDatabaseError(
          `tool database statement_timeout is ${row.statement_timeout}, expected ${options.statementTimeoutMs}ms`,
        );
      }

      const role = await pool.query<{ rolsuper: boolean }>(
        `SELECT rolsuper FROM pg_roles WHERE rolname = current_user`,
      );
      if (role.rows[0]?.rolsuper !== false) {
        throw new ToolDatabaseError('tool database must not connect as a superuser');
      }
    },

    close: () => pool.end(),
  };
}
