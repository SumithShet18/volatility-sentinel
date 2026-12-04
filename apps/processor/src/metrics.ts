import { Counter, Histogram, Registry } from 'prom-client';

export interface ProcessorMetrics {
  registry: Registry;
  rows: Counter<'symbol'>;
  alerts: Counter<'symbol' | 'type'>;
  invalid: Counter<'reason'>;
  latency: Histogram<'symbol'>;
}

export function createProcessorMetrics(): ProcessorMetrics {
  const registry = new Registry();
  const rows = new Counter({
    name: 'processor_volatility_rows_total',
    help: 'Volatility rows published',
    labelNames: ['symbol'],
    registers: [registry],
  });
  const alerts = new Counter({
    name: 'processor_alerts_total',
    help: 'Episode alerts published',
    labelNames: ['symbol', 'type'],
    registers: [registry],
  });
  const invalid = new Counter({
    name: 'processor_invalid_messages_total',
    help: 'Messages routed to the DLQ',
    labelNames: ['reason'],
    registers: [registry],
  });
  const latency = new Histogram({
    name: 'processor_ingestion_latency_ms',
    help: 'Measured delay between candle close and processing',
    labelNames: ['symbol'],
    buckets: [50, 100, 250, 500, 1000, 2500, 5000, 15_000, 60_000],
    registers: [registry],
  });

  return { registry, rows, alerts, invalid, latency };
}
