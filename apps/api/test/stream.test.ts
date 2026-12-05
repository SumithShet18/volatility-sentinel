import { describe, expect, it } from 'vitest';
import { loadConfig } from '@volsentry/config';
import { createStreamHub, type SseClient } from '../src/stream.js';

function client(options: {
  id: string;
  channels: Array<'volatility' | 'alerts' | 'investigations'>;
  symbols?: string[] | null;
  accept?: boolean;
}): SseClient & { chunks: string[]; ended: boolean } {
  const chunks: string[] = [];
  const state = { ended: false };
  return {
    id: options.id,
    channels: new Set(options.channels),
    symbols:
      options.symbols === undefined ? null : options.symbols ? new Set(options.symbols) : null,
    chunks,
    get ended() {
      return state.ended;
    },
    write(chunk) {
      if (options.accept === false) return false;
      chunks.push(chunk);
      return true;
    },
    end() {
      state.ended = true;
    },
    closed() {
      return state.ended;
    },
  };
}

describe('SSE hub', () => {
  it('fans out only to clients subscribed to the channel and symbol', () => {
    const hub = createStreamHub(loadConfig());
    const btc = client({ id: 'a', channels: ['volatility'], symbols: ['BTCUSDT'] });
    const eth = client({ id: 'b', channels: ['volatility'], symbols: ['ETHUSDT'] });
    const alerts = client({ id: 'c', channels: ['alerts'] });

    const removeBtc = hub.addClient(btc);
    hub.addClient(eth);
    hub.addClient(alerts);

    hub.broadcast({ channel: 'volatility', symbol: 'BTCUSDT', data: { close: 1 } });
    hub.broadcast({ channel: 'alerts', symbol: 'BTCUSDT', data: { alertId: 'x' } });

    expect(btc.chunks).toHaveLength(1);
    expect(btc.chunks[0]).toContain('event: volatility');
    expect(eth.chunks).toHaveLength(0);
    expect(alerts.chunks).toHaveLength(1);

    expect(hub.stats()).toMatchObject({ clients: 3, received: 2, sent: 2 });
    removeBtc();
    expect(hub.stats().clients).toBe(2);
  });

  it('counts events dropped by slow clients', () => {
    const hub = createStreamHub(loadConfig());
    hub.addClient(client({ id: 'slow', channels: ['volatility'], accept: false }));

    hub.broadcast({ channel: 'volatility', symbol: 'BTCUSDT', data: { close: 1 } });

    expect(hub.stats()).toMatchObject({ sent: 0, dropped: 1 });
  });

  it('closes every client on shutdown', async () => {
    const hub = createStreamHub(loadConfig());
    const open = client({ id: 'open', channels: ['alerts'] });
    hub.addClient(open);

    await hub.close();

    expect(open.ended).toBe(true);
    expect(hub.stats().clients).toBe(0);
  });
});
