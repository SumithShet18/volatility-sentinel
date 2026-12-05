import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  filterCandles,
  listCandleCsvFiles,
  listMonthlyCandleCsvFiles,
  normaliseEpochMs,
  parseCandleCsv,
  parseCandleCsvDetailed,
} from '../src/archive-candles.js';

const microsecondCsv = [
  '1790812800000000,83623.59,83660.01,83578.00,83578.01,28.93519,1790812859999999,2419857.11,4552,14.59,1220287.66,0',
  '1790812860000000,83578.01,83578.01,83550.00,83557.25,12.74545,1790812919999999,1065006.09,1162,8.73,729518.29,0',
].join('\n');

describe('Binance archive parser', () => {
  it('normalises millisecond and microsecond epochs', () => {
    expect(normaliseEpochMs('1652050500000')).toBe(1_652_050_500_000);
    expect(normaliseEpochMs('1790812800000000')).toBe(1_790_812_800_000);
    expect(() => normaliseEpochMs('nope')).toThrow(/Invalid epoch/);
  });

  it('parses a kline CSV into validated candles', () => {
    const candles = parseCandleCsv(microsecondCsv, 'BTCUSDT', 1_790_812_900_000);

    expect(candles).toHaveLength(2);
    expect(candles[0]?.openTime).toBe(1_790_812_800_000);
    expect(candles[0]?.closeTime).toBe(1_790_812_859_999);
    expect(candles[0]?.close).toBe(83578.01);
    expect(candles[0]?.quoteVolume).toBe(2419857.11);
    expect(candles[1]?.trades).toBe(1162);
  });

  it('rejects malformed rows with the line number', () => {
    expect(() => parseCandleCsv('1,2,3', 'BTCUSDT')).toThrow(/row 1/);
    expect(() => parseCandleCsv('bad,row,here', 'BTCUSDT')).toThrow(/row 1/);
  });

  it('filters rows to a half-open close-time window', () => {
    const candles = parseCandleCsv(microsecondCsv, 'BTCUSDT');
    const from = new Date(candles[0]?.closeTime ?? 0);
    const to = new Date(candles[1]?.closeTime ?? 0);

    expect(filterCandles(candles, from, to)).toHaveLength(1);
    expect(filterCandles(candles, undefined, undefined)).toHaveLength(2);
  });

  it('keeps gaps as gaps instead of synthesising candles', () => {
    const rows = parseCandleCsv(
      [
        '1652050500000,100,101,99,100.5,1,1652050559999,100.5,10,0,0,0',
        '1652050800000,100.5,102,100,101.5,1,1652050859999,101.5,10,0,0,0',
      ].join('\n'),
      'BTCUSDT',
    );
    expect(rows).toHaveLength(2);
    expect((rows[1]?.openTime ?? 0) - (rows[0]?.openTime ?? 0)).toBe(300_000);
  });

  it('skips zero-volume placeholder rows with a corrupt close time', () => {
    const parsed = parseCandleCsvDetailed(
      [
        '1608559680000,22646.53,22646.53,22646.53,22646.53,0,1608559739999,0,0,0,0,0',
        '1608559740000,22646.53,22646.53,22646.53,22646.53,0,1608558440521,0,0,0,0,0',
        '1608573600000,22693.65,22800,22621.44,22788.26,171.4,1608573659999,3892878,3740,0,0,0',
      ].join('\n'),
      'BTCUSDT',
    );
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.skippedPlaceholders).toBe(1);
    expect((parsed.rows[1]?.openTime ?? 0) - (parsed.rows[0]?.openTime ?? 0)).toBe(13_920_000);
  });

  it('still rejects an invalid row that contains trades', () => {
    expect(() =>
      parseCandleCsvDetailed(
        '1608559740000,22646.53,22646.53,22646.53,22646.53,1,1608558440521,10,2,0,0,0',
        'BTCUSDT',
      ),
    ).toThrow(/closeTime must be after openTime/);
  });
});

describe('archive file listing', () => {
  it('selects monthly files intersecting a date range and ignores daily/zips', () => {
    const root = mkdtempSync(join(tmpdir(), 'vs-archive-'));
    const symbolDir = join(root, 'BTCUSDT');
    mkdirSync(join(symbolDir, 'daily'), { recursive: true });
    for (const name of [
      'BTCUSDT-1m-2019-12.csv',
      'BTCUSDT-1m-2020-01.csv',
      'BTCUSDT-1m-2020-02.csv',
      'BTCUSDT-1m-2020-02.zip',
      'ETHUSDT-1m-2020-01.csv',
    ]) {
      writeFileSync(join(symbolDir, name), '');
    }
    writeFileSync(join(symbolDir, 'daily', 'BTCUSDT-1m-2026-10-01.csv'), '');

    try {
      const files = listMonthlyCandleCsvFiles(
        root,
        'BTCUSDT',
        new Date('2020-01-01T00:00:00Z'),
        new Date('2020-03-01T00:00:00Z'),
      );
      expect(files.map((file) => file.split(/[\\/]/).pop())).toEqual([
        'BTCUSDT-1m-2020-01.csv',
        'BTCUSDT-1m-2020-02.csv',
      ]);
      expect(listCandleCsvFiles(root, 'BTCUSDT')).toHaveLength(1);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
