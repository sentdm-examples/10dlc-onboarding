// Errors of the Sent API as this repository sees them: the HTTP status, Sent's error code and the field level details of the body.
// The code of a failed request is the one of the Sent error catalog (https://docs.sent.dm/reference/api/error-catalog), for example
// VALIDATION_001 or CONFLICT_017.

export class SentApiError extends Error {
  readonly status: number | null;
  readonly code: string | null;
  readonly details: Record<string, string[]> | null;
  readonly requestId: string | null;
  readonly docUrl: string | null;

  constructor(input: { status: number | null; code: string | null; message: string; details?: Record<string, string[]> | null; requestId?: string | null; docUrl?: string | null }) {
    super(input.message);
    this.name = 'SentApiError';
    this.status = input.status;
    this.code = input.code;
    this.details = input.details ?? null;
    this.requestId = input.requestId ?? null;
    this.docUrl = input.docUrl ?? null;
  }
}

// Thrown before any request leaves the process, by a client that was not given permission to write. The console uses it so that a real key
// can never change a brand or a campaign: a registration is filed with The Campaign Registry and cannot be taken back.
export class WritesDisabledError extends Error {
  readonly operation: string;
  constructor(operation: string) {
    super(`${operation} is a write, and this client is read only. Registrations are filed with The Campaign Registry, so the console writes only to the offline mock of Sent.`);
    this.name = 'WritesDisabledError';
    this.operation = operation;
  }
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}
