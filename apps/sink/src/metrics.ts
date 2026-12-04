import { Counter, Registry } from 'prom-client';

export interface SinkMetrics {
  registry: Registry;
  volatility: Counter;
  alerts: Counter<'type'>;
  invalid: Counter;
  dbErrors: Counter;
}

export function createSinkMetrics(): SinkMetrics {
  const registry = new Registry();
  const volatility = new Counter({
    name: 'sink_volatility_written_total',
    help: 'Volatility rows upserted',
    registers: [registry],
  });
  const alerts = new Counter({
    name: 'sink_alerts_written_total',
    help: 'Alert events inserted',
    labelNames: ['type'],
    registers: [registry],
  });
  const invalid = new Counter({
    name: 'sink_invalid_messages_total',
    help: 'Messages routed to the DLQ',
    registers: [registry],
  });
  const dbErrors = new Counter({
    name: 'sink_db_errors_total',
    help: 'Database write failures',
    registers: [registry],
  });

  return { registry, volatility, alerts, invalid, dbErrors };
}
