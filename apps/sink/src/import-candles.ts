import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { loadConfig } from '@volsentry/config';
import { symbolSchema, type Kline, type Symbol } from '@volsentry/schemas';
import {
  filterCandles,
  listCandleCsvFiles,
  listMonthlyCandleCsvFiles,
  parseCandleCsvDetailed,
} from './archive-candles.js';
import {
  ARCHIVE_FILE_UPSERT,
  archiveFileParams,
  sha256Hex,
  summariseArchiveFile,
  type ArchiveFileRecord,
} from './archive-manifest.js';
import { runMigrations } from './migrations.js';
import { candleBulkInsert } from './queries.js';

type Layout = 'auto' | 'monthly' | 'daily';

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

function parseLayout(): Layout {
  const value = argument('layout') ?? 'auto';
  if (value !== 'auto' && value !== 'monthly' && value !== 'daily') {
    throw new Error(`Invalid --layout: ${value} (expected auto, monthly or daily)`);
  }
  return value;
}

async function insertCandles(db: Pick<Pool, 'query'>, rows: readonly Kline[]): Promise<void> {
  // 5000 rows × 12 parameters = 60k bind parameters, under the 65k protocol
  // limit, and an order of magnitude fewer round trips than 1000-row batches.
  for (let start = 0; start < rows.length; start += 5000) {
    const { text, values } = candleBulkInsert(rows.slice(start, start + 5000), 'archive');
    await db.query(text, values);
  }
}

function writeManifest(path: string, records: readonly ArchiveFileRecord[]): void {
  const files = [...records]
    .sort((left, right) =>
      (left.symbol + left.fileName).localeCompare(right.symbol + right.fileName),
    )
    .map((record) => ({
      fileName: record.fileName,
      sha256: record.fileSha256,
      symbol: record.symbol,
      bytes: record.bytes,
      rows: record.rowCount,
      firstOpenTime: new Date(record.firstOpenTime).toISOString(),
      lastCloseTime: new Date(record.lastCloseTime).toISOString(),
    }));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ files }, null, 2)}\n`, 'utf8');
}

const config = loadConfig({
  path:
    process.env.CONFIG_PATH ??
    fileURLToPath(new URL('../../../config/default.yaml', import.meta.url)),
});
const directory = argument('dir') ?? process.env.CANDLE_DIR ?? 'data/raw';
const from = parseDate('from');
const to = parseDate('to');
const layout = parseLayout();
const manifestOut = argument('manifest-out');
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

const resume = process.argv.includes('--resume');
const existing = new Map<string, ArchiveFileRecord>();
if (pool) {
  const rows = await pool.query<{
    file_sha256: string;
    file_name: string;
    symbol: Symbol;
    bytes: string;
    row_count: number;
    first_open_time: Date | string;
    last_close_time: Date | string;
  }>(
    `SELECT file_sha256, file_name, symbol, bytes, row_count,
            first_open_time, last_close_time
     FROM archive_files`,
  );
  for (const row of rows.rows) {
    existing.set(row.file_sha256, {
      fileSha256: row.file_sha256,
      fileName: row.file_name,
      symbol: row.symbol,
      bytes: Number(row.bytes),
      rowCount: Number(row.row_count),
      firstOpenTime: new Date(row.first_open_time).getTime(),
      lastCloseTime: new Date(row.last_close_time).getTime(),
    });
  }
}

const client = pool ? await pool.connect() : null;
if (client) {
  // Bulk import is idempotent and pinned by hash; trading a crash-window fsync
  // for throughput is acceptable and keeps a three-year import practical.
  await client.query('SET synchronous_commit = off');
}

const manifest: ArchiveFileRecord[] = [];
const seen = new Set<string>();
let total = 0;
try {
  for (const symbol of symbols) {
    const files =
      layout === 'monthly'
        ? listMonthlyCandleCsvFiles(directory, symbol, from, to)
        : listCandleCsvFiles(directory, symbol);
    if (files.length === 0) {
      console.warn(`${symbol}: no CSV files found under ${directory}`);
      continue;
    }

    let symbolTotal = 0;
    for (const file of files) {
      const bytes = readFileSync(file);
      const fileSha256 = sha256Hex(bytes);
      const known = existing.get(fileSha256);
      if (resume && known) {
        if (!seen.has(fileSha256)) {
          manifest.push(known);
          seen.add(fileSha256);
        }
        console.log(`${symbol} ${basename(file)}: skipped (already imported)`);
        continue;
      }

      const parsed = parseCandleCsvDetailed(bytes.toString('utf8'), symbol);
      const parsedRows = parsed.rows;
      const rows = filterCandles(parsedRows, from, to);
      const record = summariseArchiveFile(
        basename(file),
        symbol,
        parsedRows,
        bytes.byteLength,
        fileSha256,
      );

      if (rows.length > 0) {
        if (client) {
          const started = Date.now();
          await client.query('BEGIN');
          try {
            await insertCandles(client, rows);
            await client.query(ARCHIVE_FILE_UPSERT, archiveFileParams(record));
            await client.query('COMMIT');
          } catch (error) {
            await client.query('ROLLBACK');
            throw error;
          }
          console.log(`  inserted in ${Date.now() - started}ms`);
        }
        symbolTotal += rows.length;
        if (!seen.has(fileSha256)) {
          manifest.push(record);
          seen.add(fileSha256);
        }
      }
      console.log(
        `${symbol} ${basename(file)}: ${rows.length}/${parsedRows.length} rows${
          rows.length === 0 ? ' (outside range)' : ''
        }${parsed.skippedPlaceholders > 0 ? ` (${parsed.skippedPlaceholders} placeholder rows skipped)` : ''}`,
      );
    }

    console.log(`${symbol}: ${symbolTotal} candles from ${files.length} file(s)`);
    total += symbolTotal;
  }
} finally {
  client?.release();
  await pool?.end();
}

if (manifestOut && !dryRun) {
  writeManifest(manifestOut, manifest);
  console.log(`wrote manifest for ${manifest.length} file(s) to ${manifestOut}`);
}

if (total === 0 && manifest.length === 0) {
  console.error('No candles imported. Check --dir, --from and --to.');
  process.exitCode = 1;
} else {
  console.log(`imported ${total} candles${dryRun ? ' (dry run)' : ''}`);
}
