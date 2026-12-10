import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { configVersion, loadConfig } from '@volsentry/config';
import {
  findSimilarEpisodesTool,
  type AlertRef,
  type Queryable,
  type ToolContext,
} from '@volsentry/agents-core';
import { symbolSchema, type Symbol } from '@volsentry/schemas';

/**
 * Proves the archive analogue index against the real database: it anchors on an
 * actual archived episode, runs `find_similar_episodes`, validates the output
 * against the tool schema, and checks that no analogue starts inside the
 * 24-hour blind window before the anchor.
 */

function argument(name: string): string | undefined {
  const prefix = `--${name}=`;
  return process.argv.find((value) => value.startsWith(prefix))?.slice(prefix.length);
}

const config = loadConfig({
  path:
    process.env.CONFIG_PATH ?? fileURLToPath(new URL('../../config/default.yaml', import.meta.url)),
});
const symbol: Symbol = symbolSchema.parse(argument('symbol') ?? 'BTCUSDT');
const limit = Number(argument('limit') ?? 5);
const outPath =
  argument('out') ?? fileURLToPath(new URL('../results/analogue-proof.json', import.meta.url));

const pool = new Pool({ connectionString: config.database.url });
const db: Queryable = {
  async query<T = Record<string, unknown>>(text: string, values?: readonly unknown[]) {
    const result = await pool.query(text, values as unknown[] | undefined);
    return { rows: result.rows as T[] };
  },
};

interface AnchorRow {
  alert_id: string;
  symbol: Symbol;
  tier: string;
  max_tier: string;
  started_at: Date | string;
}

// Anchor on a real episode that has at least one day of candles after it, so
// the forward 1h/4h/24h lookups have data to find.
const anchorResult = await db.query<AnchorRow>(
  `SELECT e.alert_id, e.symbol, e.tier, e.max_tier, e.started_at
     FROM episodes e
    WHERE e.symbol = $1
      AND e.source = 'archive'
      AND e.closed_at IS NOT NULL
      AND e.max_tier IN ('High', 'Elevated')
      AND EXISTS (
        SELECT 1 FROM candles c
         WHERE c.symbol = e.symbol AND c.ts >= e.started_at + interval '24 hours'
      )
    ORDER BY CASE e.max_tier WHEN 'High' THEN 0 ELSE 1 END, e.started_at DESC
    LIMIT 1`,
  [symbol],
);
const anchor = anchorResult.rows[0];
if (!anchor) {
  throw new Error(
    `No archived episode for ${symbol}. Run "npm run archive:index -- --symbols=${symbol}" first.`,
  );
}

const alert: AlertRef = {
  alertId: anchor.alert_id,
  symbol: anchor.symbol,
  ts: new Date(anchor.started_at).toISOString(),
  tier: anchor.max_tier as AlertRef['tier'],
  episodeStart: new Date(anchor.started_at).toISOString(),
  source: 'archive',
};

const ctx: ToolContext = { db, config, alert };
const raw = await findSimilarEpisodesTool.run({ symbol, limit }, ctx);
const output = findSimilarEpisodesTool.outputSchema.parse(raw);

const asOfMs = Date.parse(output.asOf);
const blindWindowMinutes = 24 * 60;
const maskViolations = output.analogues.filter(
  (analogue) => Date.parse(analogue.start) >= asOfMs - blindWindowMinutes * 60_000,
);

const lines: string[] = [];
lines.push(`# Analogue index proof — ${symbol}`);
lines.push('');
lines.push(`Anchor episode: \`${alert.alertId}\` (${alert.tier}) at ${alert.ts}.`);
lines.push(`Config version: \`${configVersion(config.detector)}\`.`);
lines.push(
  output.features === null
    ? 'Anchor features: none stored next to the episode.'
    : `Anchor features: vol15m=${output.features.vol15m.toFixed(6)}, ` +
        `z=${output.features.z.toFixed(4)}, ` +
        `volumeRatio=${output.features.volumeRatio === null ? 'n/a' : output.features.volumeRatio.toFixed(4)}.`,
);
lines.push('');
lines.push(
  `Analogues returned: ${output.analogues.length} (minimum ${output.minAnalogues}; ` +
    `insufficient history: ${output.insufficientHistory}).`,
);
lines.push('');
lines.push('| Episode | Start | Max tier | Duration (min) | Distance | 1h | 4h | 24h |');
lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
for (const analogue of output.analogues) {
  const format = (value: number | null): string =>
    value === null ? 'n/a' : `${(value * 100).toFixed(2)}%`;
  lines.push(
    `| ${analogue.episodeId} | ${analogue.start} | ${analogue.maxTier} | ` +
      `${analogue.durationMinutes.toFixed(0)} | ${analogue.distance.toFixed(4)} | ` +
      `${format(analogue.forwardReturns.h1)} | ${format(analogue.forwardReturns.h4)} | ` +
      `${format(analogue.forwardReturns.h24)} |`,
  );
}
lines.push('');
lines.push('## Forward summary');
lines.push('');
lines.push('| Horizon | Samples | Mean | Median | Positive share |');
lines.push('| --- | --- | --- | --- | --- |');
for (const summary of output.forwardSummary) {
  const format = (value: number | null): string =>
    value === null ? 'n/a' : `${(value * 100).toFixed(2)}%`;
  lines.push(
    `| ${summary.horizonHours}h | ${summary.samples} | ${format(summary.mean)} | ` +
      `${format(summary.median)} | ` +
      `${summary.positiveShare === null ? 'n/a' : `${(summary.positiveShare * 100).toFixed(0)}%`} |`,
  );
}
lines.push('');
lines.push('## Lookahead check');
lines.push('');
lines.push(
  maskViolations.length === 0
    ? `Every analogue starts at least 24 hours before the anchor (${output.analogues.length} checked).`
    : `FAILED: ${maskViolations.length} analogue(s) start inside the 24-hour blind window.`,
);
lines.push('');

const markdown = `${lines.join('\n')}`;
const markdownPath = outPath.replace(/\.json$/u, '.md');
mkdirSync(dirname(outPath), { recursive: true });
mkdirSync(dirname(markdownPath), { recursive: true });
writeFileSync(
  outPath,
  `${JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      anchor: alert,
      configVersion: configVersion(config.detector),
      output,
      maskViolations,
      maskOk: maskViolations.length === 0,
    },
    null,
    2,
  )}\n`,
  'utf8',
);
writeFileSync(markdownPath, markdown, 'utf8');

console.log(markdown);
console.log(`\nwrote ${outPath} and ${markdownPath}`);

await pool.end();
if (maskViolations.length > 0) process.exitCode = 1;
