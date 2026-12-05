import { useEffect, useRef, useState } from 'react';
import { api, type AlertRow, type InvestigationDetail, type VolatilityPoint } from '../lib/api';

export interface LiveEvent {
  channel: 'volatility' | 'alerts' | 'investigations';
  data: VolatilityPoint | AlertRow | InvestigationDetail['report'];
}

/** Subscribes to the API server-sent event stream with automatic reconnects. */
export function useLiveStream(
  onEvent: (event: LiveEvent) => void,
  channels: Array<LiveEvent['channel']> = ['volatility', 'alerts'],
): { connected: boolean; error: string | null } {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const source = new EventSource(api.streamUrl(channels));
    let disposed = false;

    const parse = (channel: LiveEvent['channel']) => (event: MessageEvent<string>) => {
      try {
        handler.current({ channel, data: JSON.parse(event.data) });
      } catch {
        // Ignore malformed frames; the API validates before writing them.
      }
    };

    const handlers = channels.map((channel) => [channel, parse(channel)] as const);
    for (const [channel, listener] of handlers) {
      source.addEventListener(channel, listener as EventListener);
    }

    source.onopen = () => {
      if (disposed) return;
      setConnected(true);
      setError(null);
    };
    source.onerror = () => {
      if (disposed) return;
      setConnected(false);
      setError('Live stream disconnected; the browser will retry.');
    };

    return () => {
      disposed = true;
      for (const [channel, listener] of handlers) {
        source.removeEventListener(channel, listener as EventListener);
      }
      source.close();
    };
  }, [channels.join(',')]);

  return { connected, error };
}
