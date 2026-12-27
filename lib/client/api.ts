import type { Issue } from '@/src/validate';

// A thin fetch wrapper for the console's own API. Errors keep the status, the code, the plain words and, for a refused registration, the issues.

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly steps: string[];
  readonly issues: Issue[];

  constructor(status: number, body: { error?: string; message?: string; headline?: string; steps?: string[]; issues?: Issue[] }) {
    super(body.headline ?? body.message ?? body.error ?? `The request failed with ${status}.`);
    this.name = 'ApiError';
    this.status = status;
    this.code = body.error ?? 'error';
    this.steps = body.steps ?? [];
    this.issues = body.issues ?? [];
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const response = await fetch(path, {
    method: init.method ?? 'GET',
    headers: init.body === undefined ? undefined : { 'content-type': 'application/json' },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    cache: 'no-store',
  });
  const text = await response.text();
  let parsed: unknown = {};
  try {
    parsed = text === '' ? {} : JSON.parse(text);
  } catch {
    parsed = { error: 'bad_response', message: 'The server answered with something that is not JSON.' };
  }
  if (!response.ok) throw new ApiError(response.status, parsed as ConstructorParameters<typeof ApiError>[1]);
  return parsed as T;
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
