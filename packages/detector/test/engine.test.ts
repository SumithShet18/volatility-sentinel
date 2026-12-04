import { describe, expect, it } from 'vitest';
import { DetectorEngine } from '../src/engine.js';
import type { DetectorOutput } from '../src/types.js';
import { MINUTE_MS } from '../src/features.js';
import { buildKlines, calmCloses, testSettings } from './helpers.js';

function run(engine: DetectorEngine, closes: readonly number[]): DetectorOutput[] {
  return buildKlines(closes)
    .map((kline) => engine.process(kline))
    .filter((output): output is DetectorOutput => output !== null);
}

function injectDrop(closes: number[], at: number, drop: number): number[] {
  const result = closes.slice();
  const previous = result[at - 1]!;
  result[at] = previous * (1 - drop);
  for (let index = at + 1; index < result.length; index += 1) {
    result[index] = result[at]! * (1 + 0.0002 * (index - at));
  }
  return result;
}

describe('DetectorEngine', () => {
  it('warms up before producing a baseline z-score', () => {
    const engine = new DetectorEngine('BTCUSDT', testSettings());
    const outputs = run(engine, calmCloses(60));

    expect(outputs[0]!.row.warmingUp).toBe(true);
    expect(outputs[0]!.row.z).toBeNull();
    expect(outputs.at(-1)!.row.warmingUp).toBe(false);
    expect(outputs.at(-1)!.row.baselineMean).not.toBeNull();
    expect(outputs.flatMap((output) => output.alerts)).toEqual([]);
  });

  it('ignores duplicate and out-of-order candles', () => {
    const engine = new DetectorEngine('BTCUSDT', testSettings());
    const klines = buildKlines(calmCloses(10));

    expect(engine.process(klines[3]!)).not.toBeNull();
    expect(engine.process(klines[3]!)).toBeNull();
    expect(engine.process(klines[2]!)).toBeNull();
  });

  it('reports gaps and does not compute across them', () => {
    const engine = new DetectorEngine('BTCUSDT', testSettings());
    const klines = buildKlines(calmCloses(31));
    let gapOutput: DetectorOutput | null = null;

    for (let index = 0; index <= 29; index += 1) {
      if (index === 20) continue;
      const output = engine.process(klines[index]!);
      if (index === 21) gapOutput = output;
    }

    expect(gapOutput).not.toBeNull();
    expect(gapOutput!.row.gapMinutes).toBe(1);
    expect(gapOutput!.row.vol5m).toBeNull();
  });

  it('opens and closes a High episode with one alert id', () => {
    const settings = testSettings({ elevatedZ: 3, highZ: 5, exitConfirmMinutes: 2 });
    const engine = new DetectorEngine('BTCUSDT', settings);
    const closes = injectDrop(calmCloses(220), 90, 0.03);
    const outputs = run(engine, closes);
    const alerts = outputs.flatMap((output) => output.alerts);

    const open = alerts.find((alert) => alert.type === 'open');
    const close = alerts.find((alert) => alert.type === 'close');
    expect(open).toBeDefined();
    expect(open!.tier).toBe('High');
    expect(close).toBeDefined();
    expect(close!.alertId).toBe(open!.alertId);
    expect(close!.tier).toBe('High');
    expect(outputs.at(-1)!.row.inEpisode).toBe(false);
  });

  it('escalates Elevated to High inside the same episode', () => {
    const settings = testSettings({ elevatedZ: 1.5, highZ: 6, exitConfirmMinutes: 2 });
    const engine = new DetectorEngine('BTCUSDT', settings);
    const baseline = calmCloses(120);
    const closes = injectDrop(baseline, 90, 0.0025);
    closes[96] = closes[95]! * 0.97;
    for (let index = 97; index < 160; index += 1) {
      closes[index] = closes[96]! * (1 + 0.0001 * (index - 96));
    }
    const outputs = run(engine, closes);
    const alerts = outputs.flatMap((output) => output.alerts);

    expect(alerts[0]?.type).toBe('open');
    expect(alerts[0]?.tier).toBe('Elevated');
    expect(alerts.some((alert) => alert.type === 'escalate' && alert.tier === 'High')).toBe(true);
  });

  it('enforces the post-episode cooldown', () => {
    const settings = testSettings({
      elevatedZ: 1.5,
      highZ: 5,
      exitZ: 0.5,
      exitConfirmMinutes: 1,
      cooldownMinutes: 30,
    });
    const engine = new DetectorEngine('BTCUSDT', settings);

    let closeOpenTime: number | null = null;
    for (const kline of buildKlines(injectDrop(calmCloses(220), 90, 0.03))) {
      const output = engine.process(kline);
      if (output?.alerts.some((alert) => alert.type === 'close')) {
        closeOpenTime = kline.openTime;
        break;
      }
    }
    expect(closeOpenTime).not.toBeNull();

    const withinCooldown = injectDrop(calmCloses(40), 4, 0.03);
    const during = buildKlines(withinCooldown, { startTime: closeOpenTime! + MINUTE_MS }).map(
      (kline) => engine.process(kline),
    );

    expect(
      during.flatMap((output) => output?.alerts ?? []).filter((alert) => alert.type === 'open'),
    ).toEqual([]);
    expect(engine.state().inEpisode).toBe(false);

    const afterStart = closeOpenTime! + 41 * MINUTE_MS;
    const afterCooldown = calmCloses(60, 0.02);
    const after = buildKlines(afterCooldown, { startTime: afterStart }).map((kline) =>
      engine.process(kline),
    );

    expect(
      after.flatMap((output) => output?.alerts ?? []).some((alert) => alert.type === 'open'),
    ).toBe(true);
  });
});
