import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { createToolDatabase, readAlertSignal } from '@volsentry/agents-core';
import { createInvestigationRunner } from '../../apps/agents/src/runner.js';
import { loadConfig } from '@volsentry/config';

const configPath = fileURLToPath(new URL('../../config/default.yaml', import.meta.url));
const config = loadConfig({ path: configPath });

if (!config.database.readOnlyUrl) {
  throw new Error('DATABASE_READONLY_URL is required');
}

const alertId = process.argv[2];
const alertType = (process.argv[3] ?? 'open') as 'open' | 'escalate' | 'close';
if (alertId === undefined) {
  throw new Error('usage: tsx eval/scripts/live-smoke.ts <alertId> [open|escalate|close]');
}

const pool = new Pool({ connectionString: config.database.url });
const toolDb = createToolDatabase({
  connectionString: config.database.readOnlyUrl,
  statementTimeoutMs: config.agents.tools.statementTimeoutMs,
  applicationName: 'volsentry-live-smoke-tools',
});
await toolDb.verify();

const loaded = await readAlertSignal(pool, alertId, alertType);
if (loaded === null) throw new Error(`alert ${alertId}/${alertType} not found`);

const runner = createInvestigationRunner({
  config,
  db: pool,
  toolDb,
  publish: async () => undefined,
  notify: async () => undefined,
  logger: { warn: (obj, message) => console.error(message, obj) },
});

const started = Date.now();
const report = await runner.run({
  alert: loaded.alert,
  source: loaded.source,
  trigger: 'manual',
  investigationId: `${alertId}:manual:live-smoke-${Date.now()}`,
});

console.log(
  JSON.stringify(
    {
      investigationId: report.investigationId,
      alertId: report.alertId,
      symbol: report.symbol,
      risk: report.risk,
      headline: report.headline,
      executiveSummary: report.executiveSummary,
      route: report.route,
      degradedFlags: report.degradedFlags,
      groundedness: report.groundedness,
      usage: report.usage,
      durationMs: Date.now() - started,
      trace: report.trace.map((entry) => ({
        node: entry.node,
        status: entry.status,
        toolCalls: entry.toolCalls,
        tokens: entry.tokens,
      })),
      findings: report.findings.map((finding) => ({
        agent: finding.agent,
        confidence: finding.confidence,
        summary: finding.summary,
      })),
      analogueCount: report.analogues.length,
      sourceCount: report.sources.length,
      actions: report.recommendedActions,
    },
    null,
    2,
  ),
);

await toolDb.close();
await pool.end();
