import { fileURLToPath } from 'node:url';
import { loadConfig } from '@volsentry/config';
import { Pool } from 'pg';
import pino from 'pino';
import { runMigrations } from './migrations.js';

const config = loadConfig({
  path:
    process.env.CONFIG_PATH ??
    fileURLToPath(new URL('../../../config/default.yaml', import.meta.url)),
});
const logger = pino({ level: config.app.logLevel });
const pool = new Pool({ connectionString: config.database.url });

try {
  const applied = await runMigrations(pool);
  logger.info({ applied }, 'migrations complete');
} finally {
  await pool.end();
}
