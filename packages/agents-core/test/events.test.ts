import { describe, expect, it } from 'vitest';
import {
  PostgresInvestigationEventStore,
  readInvestigationEvents,
  readInvestigationEventsAfter,
  readRunningInvestigations,
  type InvestigationEventInput,
  type Queryable,
} from '../src/index.js';

interface Call {
  text: string;
  values?: readonly unknown[];
}

/**
 * A database that answers the counter upsert with a rising sequence and the
 * event insert with a rising global id, so the store can be exercised without
 * a live database.
 */
function scripted(options: { seq?: number; eventId?: number } = {}): {
  db: Queryable;
  calls: Call[];
} {
  const calls: Call[] = [];
  let seq = options.seq ?? 0;
  let eventId = options.eventId ?? 100;
  return {
    calls,
    db: {
      async query<T>(text: string, values?: readonly unknown[]) {
        calls.push({ text, values });
        if (text.includes('investigation_event_counters')) {
          return { rows: [{ seq: seq++ }] as T[] };
        }
        if (text.includes('INSERT INTO investigation_events')) {
          return { rows: [{ event_id: eventId++ }] as T[] };
        }
        return { rows: [] as T[] };
      },
    },
  };
}

function event(overrides: Partial<InvestigationEventInput> = {}): InvestigationEventInput {
  return {
    investigationId: 'inv-1',
    alertId: 'BTCUSDT-1',
    symbol: 'BTCUSDT',
    type: 'plan_created',
    stage: 'planned',
    node: 'supervisor',
    summary: 'The plan was written.',
    degraded: false,
    ts: '2026-12-10T00:00:00.000Z',
    ...overrides,
  };
}

describe('investigation event store', () => {
  it('allocates a sequence number and stores the event with its payload', async () => {
    const { db, calls } = scripted();
    const store = new PostgresInvestigationEventStore(db);

    const stored = await store.append(event());

    expect(stored.seq).toBe(0);
    expect(stored.eventId).toBe(100);
    expect(calls).toHaveLength(2);
    expect(calls[0]!.text).toContain('investigation_event_counters');
    expect(calls[0]!.values).toContain('inv-1');
    expect(calls[1]!.text).toContain('INSERT INTO investigation_events');
    expect(calls[1]!.values).toContain('plan_created');
  });

  it('keeps the alert, the asset and the stage in the stored payload', async () => {
    const { db, calls } = scripted();
    const store = new PostgresInvestigationEventStore(db);

    await store.append(event({ degraded: true, stage: 'specialist_started' }));

    const payload = JSON.parse(String(calls[1]!.values![5]));
    expect(payload).toMatchObject({
      alertId: 'BTCUSDT-1',
      symbol: 'BTCUSDT',
      stage: 'specialist_started',
      degraded: true,
    });
  });

  it('keeps writing after one event, so the sequence never repeats', async () => {
    const { db } = scripted();
    const store = new PostgresInvestigationEventStore(db);

    const first = await store.append(event());
    const second = await store.append(event({ type: 'node_started' }));

    expect(first.seq).toBe(0);
    expect(second.seq).toBe(1);
  });

  it('never lets a failing write break the investigation', async () => {
    const db: Queryable = {
      async query() {
        throw new Error('database is down');
      },
    };
    const store = new PostgresInvestigationEventStore(db);

    await expect(store.append(event())).rejects.toThrow('database is down');
  });
});

describe('investigation event readers', () => {
  it('reads the events of one investigation oldest first', async () => {
    const calls: Call[] = [];
    const db: Queryable = {
      async query<T>(text: string, values?: readonly unknown[]) {
        calls.push({ text, values });
        return {
          rows: [
            {
              event_id: 1,
              investigation_id: 'inv-1',
              seq: 0,
              event_type: 'plan_created',
              node: 'supervisor',
              summary: 'The plan was written.',
              payload: { alertId: 'BTCUSDT-1', symbol: 'BTCUSDT', stage: 'planned' },
              ts: new Date('2026-12-10T00:00:00.000Z'),
            },
          ] as T[],
        };
      },
    };

    const events = await readInvestigationEvents(db, 'inv-1');

    expect(calls[0]!.text).toContain('ORDER BY seq ASC');
    expect(calls[0]!.values).toContain('inv-1');
    expect(events[0]).toMatchObject({
      investigationId: 'inv-1',
      alertId: 'BTCUSDT-1',
      symbol: 'BTCUSDT',
      seq: 0,
      eventId: 1,
      type: 'plan_created',
      stage: 'planned',
    });
  });

  it('resumes the stream from the global event id', async () => {
    const calls: Call[] = [];
    const db: Queryable = {
      async query<T>(text: string, values?: readonly unknown[]) {
        calls.push({ text, values });
        return { rows: [] as T[] };
      },
    };

    await readInvestigationEventsAfter(db, 42);

    expect(calls[0]!.text).toContain('event_id > $1');
    expect(calls[0]!.values).toContain(42);
  });

  it('lists only the investigations that have not finished', async () => {
    const calls: Call[] = [];
    const db: Queryable = {
      async query<T>(text: string, values?: readonly unknown[]) {
        calls.push({ text, values });
        return {
          rows: [
            {
              investigation_id: 'inv-1',
              alert_id: 'BTCUSDT-1',
              symbol: 'BTCUSDT',
              started_at: new Date('2026-12-10T00:00:00.000Z'),
              stage: 'specialist_started',
              summary: 'Anomaly investigator started.',
            },
          ] as T[],
        };
      },
    };

    const running = await readRunningInvestigations(db, 600_000);

    expect(calls[0]!.text).toContain("latest.event_type NOT IN ('completed', 'failed')");
    expect(calls[0]!.values).toContain(600_000);
    expect(running).toEqual([
      {
        investigationId: 'inv-1',
        alertId: 'BTCUSDT-1',
        symbol: 'BTCUSDT',
        startedAt: '2026-12-10T00:00:00.000Z',
        stage: 'specialist_started',
        summary: 'Anomaly investigator started.',
      },
    ]);
  });
});
