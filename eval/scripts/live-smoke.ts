import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { createToolDatabase, readAlertSignal } from '@volsentry/agents-core';
import { createInvestigationRunner } from '../../apps/agents/src/runner.js';
import { createTelegramNotifier } from '../../apps/agents/src/telegram.js';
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

// The real notifier, with the fetch wrapped so the Telegram response (message
// id, status) is recorded without changing the production delivery path.
const telegram: {
  enabled: boolean;
  attempted: boolean;
  sent: boolean;
  messageId?: number;
  status?: number;
  error?: string;
  skipped?: string;
} = { enabled: false, attempted: false, sent: false };

const notifier = createTelegramNotifier({
  config: config.telegram,
  fetch: async (input, init) => {
    const response = await fetch(input, init);
    telegram.attempted = true;
    telegram.status = response.status;
    const body = (await response
      .clone()
      .json()
      .catch(() => undefined)) as { result?: { message_id?: number } } | undefined;
    if (typeof body?.result?.message_id === 'number') telegram.messageId = body.result.message_id;
    telegram.sent = response.ok;
    return response;
  },
});
telegram.enabled = notifier.enabled;

const runner = createInvestigationRunner({
  config,
  db: pool,
  toolDb,
  publish: async () => undefined,
  notify: async (report) => {
    if (!notifier.enabled) {
      telegram.skipped = 'telegram is not enabled in the config';
      return;
    }
    if (report.risk.level !== 'High' && report.risk.level !== 'Critical') {
      telegram.skipped = `risk level ${report.risk.level} is not sent to Telegram`;
      return;
    }
    try {
      await notifier.notify(report);
    } catch (error) {
      telegram.error = error instanceof Error ? error.message : String(error);
      telegram.sent = false;
    }
  },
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
      telegram,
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
