import type { z } from 'zod';

const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export type QueryParams = object;

export function query(params: QueryParams): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params as Record<string, unknown>)) {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  }
  const serialised = search.toString();
  return serialised ? `?${serialised}` : '';
}

async function readError(response: Response): Promise<string> {
  let detail = response.statusText || `HTTP ${response.status}`;
  try {
    const body = (await response.json()) as { error?: string; detail?: string };
    detail = body.detail ?? body.error ?? detail;
  } catch {
    // The response was not JSON; keep the status text.
  }
  return detail;
}

/**
 * Reads a JSON endpoint and validates it against the shared schema. A shape
 * that no longer matches the API is an error, never a silently empty view.
 */
export async function getJson<T>(
  path: string,
  schema: z.ZodType<T>,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    signal,
    headers: { accept: 'application/json' },
  });
  if (!response.ok) throw new ApiError(await readError(response), response.status);
  return schema.parse(await response.json());
}

/**
 * Writes to an admin endpoint. The bearer token is passed per call and is
 * never stored outside memory.
 */
export async function postJson<T>(
  path: string,
  schema: z.ZodType<T>,
  body: unknown,
  token: string,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    signal,
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new ApiError(await readError(response), response.status);
  return schema.parse(await response.json());
}

export function apiBase(): string {
  return API_BASE || window.location.origin;
}

export function streamUrl(channels: string[], symbols?: string): string {
  return `${API_BASE}/api/stream${query({ channels: channels.join(','), symbols })}`;
}
