import { useEffect, useRef, useState } from 'react';
import { streamUrl } from '../lib/api';

export type LiveChannel = 'volatility' | 'alerts' | 'investigations' | 'investigation-events';

export interface LiveEvent {
  channel: LiveChannel;
  data: unknown;
}

/**
 * Subscribes to the API server-sent event stream with automatic reconnects.
 * The stream only invalidates or patches cached server state; it is never
 * rendered on its own.
 */
export function useLiveStream(
  onEvent: (event: LiveEvent) => void,
  channels: LiveChannel[] = ['volatility', 'alerts'],
): { connected: boolean; error: string | null } {
  const handler = useRef(onEvent);
  handler.current = onEvent;
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const channelKey = channels.join(',');

  useEffect(() => {
    const source = new EventSource(streamUrl(channels));
    let disposed = false;

    const parse = (channel: LiveChannel) => (event: MessageEvent<string>) => {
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
      setError('The live connection dropped. The page will retry.');
    };

    return () => {
      disposed = true;
      for (const [channel, listener] of handlers) {
        source.removeEventListener(channel, listener as EventListener);
      }
      source.close();
    };
    // `channels` is rebuilt on every render, so the joined key drives the effect.
  }, [channelKey]);

  return { connected, error };
}
