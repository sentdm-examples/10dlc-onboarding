import { createHash } from 'node:crypto';
import { parseChannelEvent, redactEvent } from './events';
import type { Limiter } from './rate-limiter';
import { clientAddress, HttpError, json, readBytes } from './http';
import { verifyWebhook } from './signature';
import type { EventStore } from './store';

// POST /webhooks/sent. Sent signs each delivery over the raw bytes ("Webhook security"), so the body is read as bytes and checked before it is parsed, within a
// five minute window, against every configured secret (more than one while a secret is rotated). A verified delivery is recorded once, so a retry is a no-op: a version 2
// delivery under its signed `webhook-id`, and a version 1 delivery under a hash of its signed body. Every verified delivery gets a 200, including a family this console does not use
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
  // A version 2 delivery repeats the signed `webhook-id` on every attempt. A version 1 delivery signs the id of the webhook, which is the same for every event, and its
  // `x-webhook-event-id` header is outside the signature, so anyone can change it. The key is a hash of the signed body instead: a replay with another event id is still a duplicate.
  const key = verified.headers.version === 1 ? `v1:${createHash('sha256').update(bytes).digest('hex')}` : verified.headers.signedId;
  const fresh = await deps.store.record(key, redactEvent(event), new Date(nowMs));
  return json({ ok: true, duplicate: !fresh });
}
