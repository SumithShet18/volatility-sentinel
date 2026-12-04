import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DetectorEngine } from '../src/engine.js';
import { buildKlines, calmCloses, testSettings } from '../test/helpers.js';

const goldenDir = fileURLToPath(new URL('../test/golden/', import.meta.url));

const settings = testSettings({
  baselineWindowMinutes: 60,
  baselinePoints: 4,
  minBaselinePoints: 2,
  elevatedZ: 1.5,
  highZ: 5,
  exitZ: 0.5,
  exitConfirmMinutes: 2,
  cooldownMinutes: 30,
});

const closes = calmCloses(200);
closes[100] = closes[99]! * 0.97;
for (let index = 101; index < closes.length; index += 1) {
  closes[index] = closes[100]! * (1 + 0.0002 * (index - 100));
}

const engine = new DetectorEngine('BTCUSDT', settings);
const outputs = buildKlines(closes)
  .map((kline) => engine.process(kline))
  .filter((output) => output !== null);

const input = { symbol: 'BTCUSDT', settings, closes };
const expected = outputs.map((output) => ({
  row: output.row,
  alerts: output.alerts,
}));

mkdirSync(goldenDir, { recursive: true });
writeFileSync(`${goldenDir}input.json`, `${JSON.stringify(input, null, 2)}\n`);
writeFileSync(`${goldenDir}expected.json`, `${JSON.stringify(expected, null, 2)}\n`);
console.log(`wrote ${expected.length} golden rows`);
