import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { configVersion, loadConfig } from '@volsentry/config';
import { DETECTOR_VERSION, DetectorEngine } from '@volsentry/detector';
import { replayTopic } from '@volsentry/messaging';
import type { AlertEvent, Kline } from '@volsentry/schemas';
import { createProducer } from './kafka.js';
import { fetchClosedKlines } from './rest.js';

interface Options {
  symbols: string[];
  from: number;
  to: number;
  publish: boolean;
  out: string;
}

function parseArgs(argv: string[]): Options {
  const flags = new Map<string, string>();
  for (const arg of argv) {
    const [key, value] = arg.replace(/^--/, '').split('=');
    if (key) flags.set(key, value ?? 'true');
  }

  const from = Date.parse(flags.get('from') ?? '2022-05-07T00:00:00Z');
  const to = Date.parse(flags.get('to') ?? '2022-05-12T00:00:00Z');
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
    throw new Error('Usage: --from=ISO --to=ISO [--symbols=BTCUSDT,ETHUSDT] [--publish]');
  }

  return {
    symbols: (flags.get('symbols') ?? 'BTCUSDT').split(',').map((s) => s.trim()),
    from,
    to,
    publish: flags.has('publish'),
    out:
      flags.get('out') ??
      fileURLToPath(new URL('../../../.cache/replay-expected.json', import.meta.url)),
  };
}

const config = loadConfig({
  path:
    process.env.CONFIG_PATH ??
    fileURLToPath(new URL('../../../config/default.yaml', import.meta.url)),
});
const options = parseArgs(process.argv.slice(2));
const version = configVersion(config.detector);
const allAlerts: AlertEvent[] = [];
const klinesBySymbol = new Map<string, Kline[]>();

for (const symbol of options.symbols) {
  if (!config.binance.symbols.includes(symbol as never)) {
    throw new Error(`Unknown symbol ${symbol}`);
  }
  const klines = await fetchClosedKlines({
    restUrl: config.binance.restUrl,
    symbol,
    startTime: options.from,
    endTime: options.to,
    now: Date.now(),
  });
  klinesBySymbol.set(symbol, klines);

  const engine = new DetectorEngine(symbol as never, config.detector);
  for (const kline of klines) {
    const output = engine.process(kline);
    if (!output) continue;
    for (const alert of output.alerts) {
      allAlerts.push({
        ...alert,
        configVersion: version,
        detectorVersion: DETECTOR_VERSION,
        source: 'replay',
      });
    }
  }

  console.log(`${symbol}: ${klines.length} klines`);
}

allAlerts.sort((a, b) => (a.ts === b.ts ? a.type.localeCompare(b.type) : a.ts.localeCompare(b.ts)));
const summary = {
  from: new Date(options.from).toISOString(),
  to: new Date(options.to).toISOString(),
  configVersion: version,
  symbols: Object.fromEntries(
    [...klinesBySymbol.entries()].map(([symbol, klines]) => [symbol, klines.length]),
  ),
  alerts: allAlerts.map((alert) => ({
    alertId: alert.alertId,
    symbol: alert.symbol,
    type: alert.type,
    tier: alert.tier,
    episodeStart: alert.episodeStart,
    ts: alert.ts,
    z: alert.z,
  })),
};
mkdirSync(fileURLToPath(new URL('../../../.cache/', import.meta.url)), { recursive: true });
writeFileSync(options.out, `${JSON.stringify(summary, null, 2)}\n`);
console.log(`offline alerts: ${allAlerts.length} -> ${options.out}`);

if (options.publish) {
  const handle = await createProducer(config);
  const topic = replayTopic(config, 'klines');
  try {
    for (const [symbol, klines] of klinesBySymbol) {
      for (let start = 0; start < klines.length; start += 500) {
        const batch = klines.slice(start, start + 500);
        await handle.producer.send({
          topic,
          messages: batch.map((kline) => ({
            key: symbol,
            value: JSON.stringify(kline),
          })),
        });
      }
      console.log(`${symbol}: published ${klines.length} klines to ${topic}`);
    }
  } finally {
    await handle.disconnect();
  }
}
