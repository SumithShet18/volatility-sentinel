import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DetectorEngine } from '../src/engine.js';
import type { DetectorOutput, DetectorSettings } from '../src/types.js';
import { buildKlines } from './helpers.js';

interface GoldenInput {
  symbol: 'BTCUSDT';
  settings: DetectorSettings;
  closes: number[];
}

const inputPath = fileURLToPath(new URL('./golden/input.json', import.meta.url));
const expectedPath = fileURLToPath(new URL('./golden/expected.json', import.meta.url));
const input = JSON.parse(readFileSync(inputPath, 'utf8')) as GoldenInput;
const expected = readFileSync(expectedPath, 'utf8');

function project(output: DetectorOutput): unknown {
  return { row: output.row, alerts: output.alerts };
}

describe('golden stream', () => {
  it('produces the committed row and alert sequence byte for byte', () => {
    const engine = new DetectorEngine(input.symbol, input.settings);
    const actual = buildKlines(input.closes, { symbol: input.symbol })
      .map((kline) => engine.process(kline))
      .filter((output): output is DetectorOutput => output !== null)
      .map(project);

    expect(`${JSON.stringify(actual, null, 2)}\n`).toBe(expected);
  });

  it('is invariant to replay chunking and duplicate deliveries', async () => {
    const offlineEngine = new DetectorEngine(input.symbol, input.settings);
    const offline = buildKlines(input.closes, { symbol: input.symbol })
      .map((kline) => offlineEngine.process(kline))
      .filter((output): output is DetectorOutput => output !== null)
      .map(project);

    const replayEngine = new DetectorEngine(input.symbol, input.settings);
    const replay: unknown[] = [];
    const klines = buildKlines(input.closes, { symbol: input.symbol });

    for (let start = 0; start < klines.length; start += 17) {
      for (const kline of klines.slice(start, start + 17)) {
        const first = replayEngine.process(kline);
        if (first) replay.push(project(first));
        expect(replayEngine.process(kline)).toBeNull();
      }
      await Promise.resolve();
    }

    expect(replay).toEqual(offline);
  });
});
