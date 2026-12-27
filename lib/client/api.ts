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

// Fired on the window when the server refuses a request because the session is missing or has run out, so the shell can read the session again and show the sign in page.
export const SIGN_IN_REQUIRED = 'console:sign-in-required';

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: init.method ?? 'GET',
      headers: init.body === undefined ? undefined : { 'content-type': 'application/json' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: 'no-store',
    });
  } catch {
    // Each browser words this differently ("Failed to fetch", "Load failed", "NetworkError when attempting to fetch resource"), and none of them says what to do.
    throw new ApiError(0, { error: 'network', message: 'The console could not be reached. Check your connection and that the console is still running, then try again.' });
  }
  const text = await response.text();
  let parsed: unknown = {};
  try {
    parsed = text === '' ? {} : JSON.parse(text);
  } catch {
    parsed = { error: 'bad_response', message: 'The server answered with something that is not JSON.' };
  }
  if (!response.ok) {
    const body = parsed as ConstructorParameters<typeof ApiError>[1];
    if (response.status === 401 && body.error === 'sign_in') window.dispatchEvent(new Event(SIGN_IN_REQUIRED));
    throw new ApiError(response.status, body);
  }
  return parsed as T;
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
