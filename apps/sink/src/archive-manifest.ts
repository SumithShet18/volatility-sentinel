import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Kline, Symbol } from '@volsentry/schemas';

/** Hash of the exact bytes that were parsed, not of a re-encoded string. */
export function sha256Hex(content: Buffer | string): string {
  return createHash('sha256').update(content).digest('hex');
}

export interface ArchiveFileRecord {
  fileName: string;
  fileSha256: string;
  symbol: Symbol;
  bytes: number;
  rowCount: number;
  firstOpenTime: number;
  lastCloseTime: number;
}

/**
 * Summarises a whole CSV file (before any date filtering). File-level metadata
 * is stable across range-limited imports: re-importing one month with a
 * narrower `--from/--to` must not rewrite the pinned hash or row count.
 */
export function summariseArchiveFile(
  fileName: string,
  symbol: Symbol,
  rows: readonly Kline[],
  bytes: number,
  fileSha256: string,
): ArchiveFileRecord {
  if (rows.length === 0) throw new Error(`${fileName} contains no candles`);
  let firstOpenTime = rows[0]?.openTime ?? 0;
  let lastCloseTime = rows[0]?.closeTime ?? 0;
  for (const row of rows) {
    if (row.openTime < firstOpenTime) firstOpenTime = row.openTime;
    if (row.closeTime > lastCloseTime) lastCloseTime = row.closeTime;
  }
  return {
    fileName,
    fileSha256,
    symbol,
    bytes,
    rowCount: rows.length,
    firstOpenTime,
    lastCloseTime,
  };
}

export function readArchiveFileRecord(
  path: string,
  fileName: string,
  symbol: Symbol,
  rows: readonly Kline[],
): ArchiveFileRecord {
  const content = readFileSync(path);
  return summariseArchiveFile(fileName, symbol, rows, content.byteLength, sha256Hex(content));
}

/** Parameters for the `archive_files` upsert, in column order. */
export function archiveFileParams(record: ArchiveFileRecord): unknown[] {
  return [
    record.fileSha256,
    record.fileName,
    record.symbol,
    record.bytes,
    record.rowCount,
    new Date(record.firstOpenTime).toISOString(),
    new Date(record.lastCloseTime).toISOString(),
  ];
}

export const ARCHIVE_FILE_UPSERT = `
INSERT INTO archive_files (
  file_sha256, file_name, symbol, bytes, row_count,
  first_open_time, last_close_time
) VALUES ($1, $2, $3, $4, $5, $6, $7)
ON CONFLICT (file_sha256) DO UPDATE SET
  file_name = EXCLUDED.file_name,
  symbol = EXCLUDED.symbol,
  bytes = EXCLUDED.bytes,
  row_count = EXCLUDED.row_count,
  first_open_time = EXCLUDED.first_open_time,
  last_close_time = EXCLUDED.last_close_time,
  imported_at = now()
`;

/** One entry of the pinned archive manifest. */
export interface ManifestEntry {
  fileName: string;
  sha256: string;
  symbol: Symbol;
  bytes: number;
  rows: number;
  firstOpenTime: string;
  lastCloseTime: string;
}

/** What the file on disk actually contains. */
export interface ManifestFileFacts {
  sha256: string;
  bytes: number;
  /** Candle rows parsed from the file. */
  rows: number;
  /** Open times that appear more than once in the file. */
  duplicateOpenTimes: number;
}

export interface ManifestVerification {
  fileName: string;
  symbol: Symbol;
  ok: boolean;
  problems: string[];
  expected: { sha256: string; bytes: number; rows: number };
  actual: ManifestFileFacts | null;
}

/**
 * Compares a pinned manifest entry with the file on disk. Every difference is
 * reported; a file is only accepted when the hash, the byte count and the row
 * count all match and the file has no duplicate open times.
 */
export function verifyManifestEntry(
  entry: ManifestEntry,
  actual: ManifestFileFacts | null,
): ManifestVerification {
  const expected = { sha256: entry.sha256, bytes: entry.bytes, rows: entry.rows };
  if (actual === null) {
    return {
      fileName: entry.fileName,
      symbol: entry.symbol,
      ok: false,
      problems: ['file not found'],
      expected,
      actual: null,
    };
  }

  const problems: string[] = [];
  if (actual.sha256 !== entry.sha256) problems.push('sha256 mismatch');
  if (actual.bytes !== entry.bytes) problems.push('byte count mismatch');
  if (actual.rows !== entry.rows) problems.push('row count mismatch');
  if (actual.duplicateOpenTimes > 0) problems.push('duplicate open times in the source file');

  return {
    fileName: entry.fileName,
    symbol: entry.symbol,
    ok: problems.length === 0,
    problems,
    expected,
    actual,
  };
}
