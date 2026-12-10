import { describe, expect, it } from 'vitest';
import {
  renderDataQualityReport,
  type DataQualityReport,
  type MonthQuality,
  type SymbolQuality,
} from '../src/data-quality.js';

const symbolQuality: SymbolQuality = {
  symbol: 'BTCUSDT',
  firstCandle: '2020-01-01T00:00:59.999Z',
  lastCandle: '2020-01-31T23:59:59.999Z',
  rows: 44_640,
  expectedMinutes: 44_640,
  missingMinutes: 0,
  gapEvents: 0,
  maxGapMinutes: 0,
  zeroVolumeMinutes: 3,
  duplicateOpenTimes: 0,
  manifestRows: 44_640,
};

const monthQuality: MonthQuality = {
  symbol: 'BTCUSDT',
  month: '2020-01',
  rows: 44_640,
  expectedMinutes: 44_640,
  missingMinutes: 0,
  gapEvents: 0,
  maxGapMinutes: 0,
  zeroVolumeMinutes: 3,
  firstCandle: '2020-01-01T00:00:59.999Z',
  lastCandle: '2020-01-31T23:59:59.999Z',
};

const report: DataQualityReport = {
  generatedAt: '2026-12-10T00:00:00.000Z',
  from: '2020-01-01T00:00:00.000Z',
  to: '2023-01-01T00:00:00.000Z',
  archiveFiles: 101,
  verifiedFiles: 101,
  symbols: [symbolQuality],
  months: [monthQuality],
};

describe('data quality report', () => {
  it('states the range, the file count and the generated time', () => {
    const markdown = renderDataQualityReport(report);

    expect(markdown).toContain('# Archive data quality');
    expect(markdown).toContain('2020-01-01T00:00:00.000Z');
    expect(markdown).toContain('2023-01-01T00:00:00.000Z');
    expect(markdown).toContain('2026-12-10T00:00:00.000Z');
    expect(markdown).toContain('101');
  });

  it('reports one summary row per symbol with the measured gaps', () => {
    const markdown = renderDataQualityReport(report);

    expect(markdown).toContain('| BTCUSDT |');
    expect(markdown).toContain('44,640');
    expect(markdown).toContain('100.00%');
    expect(markdown).toContain('3');
  });

  it('reports one detail row per symbol and month', () => {
    const markdown = renderDataQualityReport(report);

    expect(markdown).toContain('| 2020-01 | BTCUSDT |');
  });

  it('flags a symbol whose first month starts after the month begins', () => {
    const partial = renderDataQualityReport({
      ...report,
      symbols: [{ ...symbolQuality, expectedMinutes: 30_000 }],
      months: [{ ...monthQuality, expectedMinutes: 30_000 }],
    });

    expect(partial).toContain('partial');
  });
});
