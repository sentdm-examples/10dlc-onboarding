import { parseChannelEvent, redactEvent } from './events';
import type { Limiter } from './rate-limiter';
import { clientAddress, HttpError, json, readBytes } from './http';
import { verifyWebhook } from './signature';
import type { EventStore } from './store';

// POST /webhooks/sent. Sent signs each delivery over the raw bytes ("Webhook security"), so the body is read as bytes and checked before it is parsed, within a
// five minute window, against every configured secret (more than one while a secret is rotated). A verified delivery is recorded once under its `webhook-id`, the
// header that is identical on every attempt at one event, so a retry is a no-op. Every verified delivery gets a 200, including a family this console does not use
// and a duplicate, so Sent does not retry it. A failure gets one answer that says nothing about why.

export interface WebhookDeps {
  secrets: readonly string[];
  store: EventStore;
  limiter: Limiter;
  trustProxy: boolean | number | string;
  now?: () => number;
}

export async function receiveWebhook(req: Request, deps: WebhookDeps): Promise<Response> {
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405, { allow: 'POST' });
  if (deps.secrets.length === 0) return json({ error: 'The webhook secret is not configured.' }, 503);
  if (!deps.limiter.hit(clientAddress(req, deps.trustProxy))) return json({ error: 'Too many requests.' }, 429);
  let bytes: Buffer;
  try {
    bytes = await readBytes(req);
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status);
    throw error;
  }
  const nowMs = deps.now?.() ?? Date.now();
  const verified = verifyWebhook(bytes, req.headers, deps.secrets, { nowSeconds: nowMs / 1000 });
  if (!verified.ok) return json({ error: 'The signature is not valid.' }, 401);

  let body: unknown;
  try {
    body = JSON.parse(bytes.toString('utf8'));
  } catch {
    return json({ ok: true, ignored: 'not json' });
  }
  const event = parseChannelEvent(body);
  if (!event) return json({ ok: true, ignored: 'not a channel event' });
  // A version 2 delivery repeats `webhook-id` on every attempt. A version 1 delivery names the event in `x-webhook-event-id`, and its signed id is the webhook's own, so it
  // cannot tell two events apart: "Handling Retries" says to reject a version 1 delivery that has no event id.
  const key = verified.headers.version === 1 ? (req.headers.get('x-webhook-event-id')?.trim() ?? '') : verified.headers.signedId;
  if (key === '') return json({ error: 'The event id is missing.' }, 400);
  const fresh = await deps.store.record(key, redactEvent(event), new Date(nowMs));
  return json({ ok: true, duplicate: !fresh });
}
