import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { loadConfig } from '@volsentry/config';

interface ExpectedAlert {
  alertId: string;
  symbol: string;
  type: 'open' | 'escalate' | 'close';
  tier: string;
  episodeStart: string;
  ts: string;
  z: number | null;
}

interface ExpectedSummary {
  from: string;
  to: string;
  symbols: Record<string, number>;
  alerts: ExpectedAlert[];
}

function parseArgs(argv: string[]): { expectedPath: string } {
  const flag = argv.find((arg) => arg.startsWith('--expected='));
  return {
    expectedPath:
      flag?.slice('--expected='.length) ??
      fileURLToPath(new URL('../../../.cache/replay-expected.json', import.meta.url)),
  };
}

const config = loadConfig({
  path:
    process.env.CONFIG_PATH ??
    fileURLToPath(new URL('../../../config/default.yaml', import.meta.url)),
});
const { expectedPath } = parseArgs(process.argv.slice(2));
const expected = JSON.parse(readFileSync(expectedPath, 'utf8')) as ExpectedSummary;

const pool = new Pool({ connectionString: config.database.url });
try {
  const rows = await pool.query<{
    alert_id: string;
    symbol: string;
    type: string;
    tier: string;
    episode_start: Date;
    ts: Date;
    z: number | null;
  }>(
    `SELECT alert_id, symbol, type, tier, episode_start, ts, z
       FROM alerts
      WHERE source = 'replay'
      ORDER BY ts, type, alert_id`,
  );

  const actual = rows.rows.map((row) => ({
    alertId: row.alert_id,
    symbol: row.symbol,
    type: row.type,
    tier: row.tier,
    episodeStart: row.episode_start.toISOString(),
    ts: row.ts.toISOString(),
    z: row.z,
  }));
  const wanted = [...expected.alerts].sort((a, b) =>
    a.ts === b.ts ? a.type.localeCompare(b.type) : a.ts.localeCompare(b.ts),
  );

  const mismatches: string[] = [];
  const length = Math.max(actual.length, wanted.length);
  for (let index = 0; index < length; index += 1) {
    const got = actual[index];
    const want = wanted[index];
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      mismatches.push(
        `#${index}\n  expected ${JSON.stringify(want)}\n  actual   ${JSON.stringify(got)}`,
      );
    }
  }

  const expectedTs = expected.alerts.map((alert) => alert.ts).sort();
  console.log(
    JSON.stringify(
      {
        window: { from: expected.from, to: expected.to },
        alerts: { expected: wanted.length, actual: actual.length },
        klines: expected.symbols,
        match: mismatches.length === 0,
        firstExpectedTs: expectedTs[0] ?? null,
        lastExpectedTs: expectedTs.at(-1) ?? null,
      },
      null,
      2,
    ),
  );

  if (mismatches.length > 0) {
    console.error(mismatches.slice(0, 5).join('\n'));
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}
