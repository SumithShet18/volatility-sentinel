import { useEffect, useRef, useState } from 'react';

export interface ApiState<T> {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/**
 * Runs a loader whenever `key` changes, with an abort signal and optional
 * polling. The loader is read from a ref so callers can pass an inline
 * function without retriggering the effect.
 */
export function useApi<T>(
  key: string,
  load: (signal: AbortSignal) => Promise<T>,
  pollMs = 0,
): ApiState<T> {
  const loadRef = useRef(load);
  loadRef.current = load;

  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = true;

    const run = async () => {
      try {
        const result = await loadRef.current(controller.signal);
        if (!active) return;
        setData(result);
        setError(null);
      } catch (cause) {
        if (!active || controller.signal.aborted) return;
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (active) {
          setLoading(false);
          if (pollMs > 0) timer = setTimeout(run, pollMs);
        }
      }
    };

    setLoading(true);
    void run();

    return () => {
      active = false;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [key, pollMs, nonce]);

  return { data, error, loading, reload: () => setNonce((value) => value + 1) };
}
