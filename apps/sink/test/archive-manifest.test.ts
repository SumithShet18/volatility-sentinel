import { describe, expect, it } from 'vitest';
import type { Kline } from '@volsentry/schemas';
import {
  ARCHIVE_FILE_UPSERT,
  archiveFileParams,
  sha256Hex,
  summariseArchiveFile,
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
