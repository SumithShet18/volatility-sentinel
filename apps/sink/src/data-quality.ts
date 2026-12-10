export interface SymbolQuality {
  symbol: string;
  firstCandle: string;
  lastCandle: string;
  /** Candle rows stored for the symbol. */
  rows: number;
  /** Minutes between the symbol's first candle and the end of the range. */
  expectedMinutes: number;
  /** Minutes absent from the series. */
  missingMinutes: number;
  /** Number of separate gaps. */
  gapEvents: number;
  /** Longest gap in minutes. */
  maxGapMinutes: number;
  /** Minutes whose candle has no volume at all. */
  zeroVolumeMinutes: number;
  /** Open times stored more than once. */
  duplicateOpenTimes: number;
  /** Rows counted by the archive manifest for this symbol. */
  manifestRows: number;
}

export interface MonthQuality {
  symbol: string;
  /** Calendar month in `YYYY-MM` form. */
  month: string;
  rows: number;
  expectedMinutes: number;
  missingMinutes: number;
  gapEvents: number;
  maxGapMinutes: number;
  zeroVolumeMinutes: number;
  firstCandle: string;
  lastCandle: string;
}

export interface DataQualityReport {
  /** When the report was generated. */
  generatedAt: string;
  /** Start of the measured range, inclusive. */
  from: string;
  /** End of the measured range, exclusive. */
  to: string;
  /** Archive files listed in the pinned manifest. */
  archiveFiles: number;
  /** Archive files whose SHA-256 matched the manifest. */
  verifiedFiles: number;
  symbols: SymbolQuality[];
  months: MonthQuality[];
}

function integer(value: number): string {
  return value.toLocaleString('en-US');
}

function percentage(rows: number, expected: number): string {
  if (expected <= 0) return 'n/a';
  return `${((rows / expected) * 100).toFixed(2)}%`;
}

/**
 * Renders the measured archive quality as markdown. The report states what was
 * counted and how; it never fills a missing number with an estimate.
 */
export function renderDataQualityReport(report: DataQualityReport): string {
  const lines: string[] = [];

  lines.push('# Archive data quality');
  lines.push('');
  lines.push(`Generated at ${report.generatedAt}.`);
  lines.push('');
  lines.push(
    `Measured range: ${report.from} to ${report.to} (the end is exclusive). ` +
      `Archive files in the pinned manifest: ${integer(report.archiveFiles)}; ` +
      `files whose SHA-256 matched the manifest: ${integer(report.verifiedFiles)}.`,
  );
  lines.push('');
  lines.push(
    'The archive is the Binance Vision one-minute kline dump. A *gap* is a stretch ' +
      'of minutes with no candle at all; a *zero-volume minute* is a candle that ' +
      'exists but reports no trades, which usually marks a venue outage.',
  );
  lines.push('');

  lines.push('## Summary by symbol');
  lines.push('');
  lines.push(
    '| Symbol | Candles | Expected minutes | Coverage | Missing minutes | Gaps | Longest gap (min) | Zero-volume minutes | Duplicate open times | Manifest rows |',
  );
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const symbol of report.symbols) {
    lines.push(
      `| ${symbol.symbol} | ${integer(symbol.rows)} | ${integer(symbol.expectedMinutes)} | ` +
        `${percentage(symbol.rows, symbol.expectedMinutes)} | ${integer(symbol.missingMinutes)} | ` +
        `${integer(symbol.gapEvents)} | ${integer(symbol.maxGapMinutes)} | ` +
        `${integer(symbol.zeroVolumeMinutes)} | ${integer(symbol.duplicateOpenTimes)} | ` +
        `${integer(symbol.manifestRows)} |`,
    );
  }
  lines.push('');

  lines.push('## Detail by symbol and month');
  lines.push('');
  lines.push(
    '| Month | Symbol | Candles | Expected minutes | Coverage | Missing minutes | Gaps | Longest gap (min) | Zero-volume minutes | First candle | Last candle |',
  );
  lines.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const month of report.months) {
    const partial = month.expectedMinutes < minutesInMonth(month.month);
    lines.push(
      `| ${month.month} | ${month.symbol} | ${integer(month.rows)} | ` +
        `${integer(month.expectedMinutes)}${partial ? ' (partial)' : ''} | ` +
        `${percentage(month.rows, month.expectedMinutes)} | ${integer(month.missingMinutes)} | ` +
        `${integer(month.gapEvents)} | ${integer(month.maxGapMinutes)} | ` +
        `${integer(month.zeroVolumeMinutes)} | ${month.firstCandle} | ${month.lastCandle} |`,
    );
  }
  lines.push('');

  lines.push('## How the numbers were measured');
  lines.push('');
  lines.push(
    "- **Candles**: rows in `candles` with `source = 'archive'` inside the measured range.",
  );
  lines.push(
    '- **Expected minutes**: the minutes between the first stored candle of the symbol ' +
      'and the end of its month. A symbol that started trading mid-month therefore has a ' +
      'smaller denominator and is marked `(partial)`.',
  );
  lines.push(
    '- **Missing minutes**: the sum of every gap, counted from the difference between ' +
      'consecutive candle open times.',
  );
  lines.push(
    '- **Duplicate open times**: open times stored more than once. The primary key on ' +
      '`(symbol, ts)` makes this impossible for imported rows, so a non-zero value would ' +
      'indicate a broken import.',
  );
  lines.push(
    '- **Manifest rows**: the row count recorded for the symbol by the pinned archive ' +
      'manifest, which counts parsed rows before any date filtering.',
  );
  lines.push('');

  return `${lines.join('\n')}\n`;
}

/** Minutes in a `YYYY-MM` month; the range starts at the symbol's first candle. */
function minutesInMonth(month: string): number {
  const [year, monthIndex] = month.split('-').map(Number);
  if (year === undefined || monthIndex === undefined) return 0;
  return (Date.UTC(year, monthIndex, 1) - Date.UTC(year, monthIndex - 1, 1)) / 60_000;
}
