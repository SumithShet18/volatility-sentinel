import { describe, expect, it } from 'vitest';
import type { Kline } from '@volsentry/schemas';
import {
  ARCHIVE_FILE_UPSERT,
  archiveFileParams,
  sha256Hex,
  summariseArchiveFile,
  verifyManifestEntry,
  type ManifestEntry,
} from '../src/archive-manifest.js';

const candle = (openTime: number, closeTime: number): Kline => ({
  symbol: 'BTCUSDT',
  openTime,
  closeTime,
  open: 100,
  high: 101,
  low: 99,
  close: 100.5,
  volume: 1,
  quoteVolume: 100.5,
  trades: 10,
  isClosed: true,
  ingestTime: closeTime + 1,
});

describe('archive manifest', () => {
  it('hashes the exact file bytes', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('summarises the full file range before date filtering', () => {
    const record = summariseArchiveFile(
      'BTCUSDT-1m-2022-05.csv',
      'BTCUSDT',
      [candle(1_652_050_500_000, 1_652_050_559_999), candle(1_652_050_560_000, 1_652_050_619_999)],
      1234,
      'abc123',
    );
    expect(record.rowCount).toBe(2);
    expect(record.firstOpenTime).toBe(1_652_050_500_000);
    expect(record.lastCloseTime).toBe(1_652_050_619_999);
    expect(record.bytes).toBe(1234);
    expect(archiveFileParams(record)).toHaveLength(7);
    expect(ARCHIVE_FILE_UPSERT).toContain('ON CONFLICT (file_sha256) DO UPDATE');
  });

  it('rejects an empty file rather than pinning a meaningless hash', () => {
    expect(() => summariseArchiveFile('empty.csv', 'BTCUSDT', [], 0, 'abc')).toThrow(/no candles/);
  });
});

describe('manifest verification', () => {
  const entry: ManifestEntry = {
    fileName: 'BTCUSDT-1m-2020-01.csv',
    sha256: 'abc123',
    symbol: 'BTCUSDT',
    bytes: 100,
    rows: 10,
    firstOpenTime: '2020-01-01T00:00:00.000Z',
    lastCloseTime: '2020-01-01T00:09:59.999Z',
  };

  it('accepts a file whose hash, size and row count all match', () => {
    const result = verifyManifestEntry(entry, {
      sha256: 'abc123',
      bytes: 100,
      rows: 10,
      duplicateOpenTimes: 0,
    });

    expect(result.ok).toBe(true);
    expect(result.problems).toEqual([]);
  });

  it('reports a missing file', () => {
    const result = verifyManifestEntry(entry, null);

    expect(result.ok).toBe(false);
    expect(result.problems).toEqual(['file not found']);
  });

  it('reports every mismatch it finds', () => {
    const result = verifyManifestEntry(entry, {
      sha256: 'different',
      bytes: 99,
      rows: 9,
      duplicateOpenTimes: 2,
    });

    expect(result.ok).toBe(false);
    expect(result.problems).toEqual([
      'sha256 mismatch',
      'byte count mismatch',
      'row count mismatch',
      'duplicate open times in the source file',
    ]);
  });
});
