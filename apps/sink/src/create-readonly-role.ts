import { fileURLToPath } from 'node:url';
import { loadConfig } from '@volsentry/config';
import { Pool } from 'pg';
import pino from 'pino';
import { ensureReadOnlyRole } from './readonly-role.js';

const config = loadConfig({
  path:
    process.env.CONFIG_PATH ??
    fileURLToPath(new URL('../../../config/default.yaml', import.meta.url)),
});
const logger = pino({ level: config.app.logLevel });

const password = process.env.DATABASE_READONLY_PASSWORD;
if (!password) {
  logger.error('DATABASE_READONLY_PASSWORD is required');
  process.exit(1);
}

const role = process.env.DATABASE_READONLY_ROLE ?? 'volsentry_readonly';
const pool = new Pool({ connectionString: config.database.url });

try {
  await ensureReadOnlyRole(pool, { role, password });
  logger.info({ role }, 'read-only role ready');
  if (!config.database.readOnlyUrl) {
    logger.warn('DATABASE_READONLY_URL is not set; the agents service cannot open its tool pool');
  }
} finally {
  await pool.end();
}
