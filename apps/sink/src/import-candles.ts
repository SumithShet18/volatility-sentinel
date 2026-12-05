import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { loadConfig } from '@volsentry/config';
import { symbolSchema, type Kline, type Symbol } from '@volsentry/schemas';
import { filterCandles, listCandleCsvFiles, readCandleFile } from './archive-candles.js';
import { runMigrations } from './migrations.js';
import { candleBulkInsert } from './queries.js';

function argument(name: string): string | undefined {
  const prefix = `--${name}=`;
  const match = process.argv.find((value) => value.startsWith(prefix));
  return match?.slice(prefix.length);
}

function parseDate(name: string): Date | undefined {
  const value = argument(name);
  if (!value) return undefined;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new Error(`Invalid --${name} date: ${value}`);
  return parsed;
}

async function insertCandles(pool: Pool, rows: readonly Kline[]): Promise<void> {
  for (let start = 0; start < rows.length; start += 1000) {
    const { text, values } = candleBulkInsert(rows.slice(start, start + 1000), 'archive');
    await pool.query(text, values);
  }
}

const config = loadConfig({
  path:
    process.env.CONFIG_PATH ??
    fileURLToPath(new URL('../../../config/default.yaml', import.meta.url)),
});
const directory = argument('dir') ?? process.env.CANDLE_DIR ?? 'data/raw';
const from = parseDate('from');
const to = parseDate('to');
const dryRun = process.argv.includes('--dry-run');

const requested = argument('symbols')
  ?.split(',')
  .map((value) => value.trim())
  .filter(Boolean);
const symbols: Symbol[] = requested
  ? requested.map((value) => symbolSchema.parse(value))
  : [...config.binance.symbols];

const pool = dryRun ? null : new Pool({ connectionString: config.database.url });
if (pool) {
  const applied = await runMigrations(pool);
  if (applied.length > 0) console.log(`applied migrations: ${applied.join(', ')}`);
}

let total = 0;
try {
  for (const symbol of symbols) {
    const files = listCandleCsvFiles(directory, symbol);
    if (files.length === 0) {
      console.warn(`${symbol}: no CSV files found under ${directory}`);
      continue;
    }

    let symbolTotal = 0;
    for (const file of files) {
      const rows = filterCandles(readCandleFile(file, symbol), from, to);
      if (rows.length === 0) continue;
      if (pool) await insertCandles(pool, rows);
      symbolTotal += rows.length;
    }

    console.log(`${symbol}: ${symbolTotal} candles from ${files.length} file(s)`);
    total += symbolTotal;
  }
} finally {
  await pool?.end();
}

if (total === 0) {
  console.error('No candles imported. Check --dir, --from and --to.');
  process.exitCode = 1;
} else {
  console.log(`imported ${total} candles${dryRun ? ' (dry run)' : ''}`);
}
