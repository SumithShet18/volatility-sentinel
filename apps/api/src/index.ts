import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import pino from 'pino';
import { Pool } from 'pg';
import { loadConfig } from '@volsentry/config';
import { buildApp } from './app.js';
import { createPipelineMonitor } from './pipeline.js';
import { createStreamHub } from './stream.js';

const config = loadConfig({
  path:
    process.env.CONFIG_PATH ??
    fileURLToPath(new URL('../../../config/default.yaml', import.meta.url)),
});
const logger = pino({ level: config.app.logLevel });
const pool = new Pool({ connectionString: config.database.url });
const stream = createStreamHub(config);
const pipeline = createPipelineMonitor(config);

const webDist = process.env.WEB_DIST ?? fileURLToPath(new URL('../../web/dist', import.meta.url));
const servingWeb = existsSync(join(webDist, 'index.html'));

const app = await buildApp({
  config,
  db: pool,
  stream,
  pipeline,
  logger,
  webDist: servingWeb ? webDist : null,
});

await stream.start();
if (stream.stats().kafka !== 'ok') {
  logger.warn({ error: stream.stats().lastError }, 'SSE stream started without Kafka');
}

await app.listen({ port: config.api.port, host: '0.0.0.0' });
logger.info(
  {
    port: config.api.port,
    replay: config.runtime.replayMode,
    servingWeb,
  },
  'api listening',
);

let shuttingDown = false;
async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'shutting down');
  try {
    await app.close();
  } finally {
    await stream.close();
    await pipeline.close();
    await pool.end();
  }
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void shutdown(signal).finally(() => process.exit(0));
  });
}
