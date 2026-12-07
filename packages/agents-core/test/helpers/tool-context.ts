import { fileURLToPath } from 'node:url';
import { loadConfig } from '@volsentry/config';
import type { Queryable } from '../../src/usage.js';
import type { AlertRef, ToolContext } from '../../src/tools/types.js';

export const configPath = fileURLToPath(
  new URL('../../../../config/default.yaml', import.meta.url),
);

export interface RecordedQuery {
  text: string;
  values?: readonly unknown[];
}

export interface ScriptedDb extends Queryable {
  calls: RecordedQuery[];
}

/**
 * A deterministic stand-in for the pg pool: each query returns the next scripted
 * result. Tests assert the SQL shape and the mapping, not Postgres behaviour.
 */
export function scriptedDb(responses: ReadonlyArray<{ rows: unknown[] } | Error>): ScriptedDb {
  const calls: RecordedQuery[] = [];
  let index = 0;
  return {
    calls,
    async query<T = Record<string, unknown>>(text: string, values?: readonly unknown[]) {
      calls.push({ text, values });
      const response = responses[index];
      index += 1;
      if (response === undefined) {
        throw new Error(`unexpected query ${index}: ${text}`);
      }
      if (response instanceof Error) throw response;
      return { rows: response.rows as T[] };
    },
  };
}

export const defaultAlert: AlertRef = {
  alertId: 'BTCUSDT-open-1',
  symbol: 'BTCUSDT',
  ts: '2022-11-09T12:00:00.000Z',
  tier: 'High',
  episodeStart: '2022-11-08T12:00:00.000Z',
  source: 'replay',
};

export function toolContext(
  db: Queryable,
  overrides: Partial<ToolContext> = {},
  env: NodeJS.ProcessEnv = {},
): ToolContext {
  return {
    db,
    config: loadConfig({ path: configPath, env }),
    alert: defaultAlert,
    ...overrides,
  };
}
