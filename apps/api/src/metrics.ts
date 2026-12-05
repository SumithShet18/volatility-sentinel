import { Counter, Registry } from 'prom-client';

export interface ApiMetrics {
  registry: Registry;
  requests: Counter<'method' | 'route' | 'status'>;
}

export function createApiMetrics(): ApiMetrics {
  const registry = new Registry();
  const requests = new Counter({
    name: 'api_http_requests_total',
    help: 'HTTP requests handled by the API',
    labelNames: ['method', 'route', 'status'],
    registers: [registry],
  });

  return { registry, requests };
}
