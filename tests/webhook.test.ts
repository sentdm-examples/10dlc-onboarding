import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { MAX_BODY_BYTES } from '../src/http';
import { createLimiter } from '../src/rate-limiter';
import { signPayload } from '../src/signature';
import { createMemoryStore, type EventStore } from '../src/store';
import { receiveWebhook, type WebhookDeps } from '../src/webhook';
import { channelBody, makeSecret, signedRequest } from './helpers';

const secret = makeSecret();
let store: EventStore;
let deps: WebhookDeps;
const NOW = Date.parse('2026-12-01T12:00:00.000Z');
const nowSeconds = Math.floor(NOW / 1000);

beforeEach(() => {
  store = createMemoryStore();
  deps = { secrets: [secret], store, limiter: createLimiter(1000, 60_000, () => NOW), trustProxy: false, now: () => NOW };
});

const send = (body: string, options: Parameters<typeof signedRequest>[2] = {}, extra: Record<string, string> = {}) => receiveWebhook(signedRequest(body, secret, { timestamp: nowSeconds, ...options }, undefined, extra), deps);
const json = async (response: Response) => (await response.json()) as Record<string, unknown>;

describe('refusals', () => {
  test('a GET is 405 with the allowed method', async () => {
    const response = await receiveWebhook(new Request('http://console.test/webhooks/sent'), deps);
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'POST');
  });

  test('503 when no secret is configured, before anything else is read', async () => {
    const response = await receiveWebhook(signedRequest(channelBody(), secret, { timestamp: nowSeconds }), { ...deps, secrets: [] });
    assert.equal(response.status, 503);
    assert.match(String((await json(response)).error), /not configured/);
    assert.deepEqual(await store.list(10), []);
  });

  test('401 for a bad signature', async () => {
    const response = await receiveWebhook(signedRequest(channelBody(), makeSecret(), { timestamp: nowSeconds }), deps);
    assert.equal(response.status, 401);
    assert.deepEqual(await store.list(10), []);
  });

  test('401 for a stale delivery, and the window is 300 seconds', async () => {
    assert.equal((await send(channelBody(), { timestamp: nowSeconds - 301 })).status, 401);
    assert.equal((await send(channelBody(), { timestamp: nowSeconds + 301 })).status, 401);
    assert.equal((await send(channelBody(), { timestamp: nowSeconds - 299 })).status, 200);
  });

  test('every failure of the signature gets the same status and body', async () => {
    const body = channelBody();
    const bad: Request[] = [
      signedRequest(body, makeSecret(), { timestamp: nowSeconds }),
      signedRequest(body, secret, { timestamp: nowSeconds - 4000 }),
      new Request('http://console.test/webhooks/sent', { method: 'POST', body }),
      new Request('http://console.test/webhooks/sent', { method: 'POST', body, headers: { 'webhook-id': 'x', 'webhook-timestamp': 'soon', 'webhook-signature': 'v1,AAAA' } }),
      new Request('http://console.test/webhooks/sent', { method: 'POST', body, headers: { 'webhook-id': 'x', 'webhook-timestamp': String(nowSeconds) } }),
    ];
    const seen = new Set<string>();
    for (const request of bad) {
      const response = await receiveWebhook(request, deps);
      assert.equal(response.status, 401);
      seen.add(await response.text());
    }
    assert.equal(seen.size, 1);
    assert.doesNotMatch([...seen][0] as string, /stale|timestamp|secret|header|missing/i);
  });

  test('a tampered body is refused even with a valid signature of the original', async () => {
    const body = channelBody();
    const request = signedRequest(body, secret, { timestamp: nowSeconds });
    const tampered = new Request(request.url, { method: 'POST', headers: request.headers, body: body.replace('PENDING_REVIEW', 'ACTIVE') });
    assert.equal((await receiveWebhook(tampered, deps)).status, 401);
    assert.deepEqual(await store.list(10), []);
  });

  test('413 for a body over MAX_BODY_BYTES, signed or not', async () => {
    const big = JSON.stringify({ field: 'channel', pad: 'x'.repeat(MAX_BODY_BYTES) });
    assert.ok(big.length > MAX_BODY_BYTES);
    assert.equal((await send(big)).status, 413);
    assert.equal((await receiveWebhook(new Request('http://console.test/webhooks/sent', { method: 'POST', body: big }), deps)).status, 413);
  });

  test('413 when the declared length is over the limit', async () => {
    const request = signedRequest('{}', secret, { timestamp: nowSeconds }, undefined, { 'content-length': String(MAX_BODY_BYTES + 1) });
    assert.equal((await receiveWebhook(request, deps)).status, 413);
  });

  test('a body of exactly MAX_BODY_BYTES is read', async () => {
    const pad = 'x'.repeat(MAX_BODY_BYTES - JSON.stringify({ field: 'x', pad: '' }).length);
    const body = JSON.stringify({ field: 'x', pad });
    assert.equal(Buffer.byteLength(body), MAX_BODY_BYTES);
    assert.equal((await send(body)).status, 200);
  });

  test('429 once the limiter is spent, and a limited address does not reach the signature check', async () => {
    deps.limiter = createLimiter(2, 60_000, () => NOW);
    assert.equal((await send(channelBody())).status, 200);
    assert.equal((await send(channelBody())).status, 200);
    const third = await send(channelBody());
    assert.equal(third.status, 429);
    assert.match(String((await json(third)).error), /Too many/);
    assert.equal((await receiveWebhook(signedRequest(channelBody(), makeSecret()), deps)).status, 429);
  });

  test('limits are kept for each client address behind a trusted proxy', async () => {
    deps = { ...deps, limiter: createLimiter(1, 60_000, () => NOW), trustProxy: 1 };
    const from = (address: string) => send(channelBody(), {}, { 'x-forwarded-for': address });
    assert.equal((await from('203.0.113.1')).status, 200);
    assert.equal((await from('203.0.113.2')).status, 200);
    assert.equal((await from('203.0.113.1')).status, 429);
  });

  test('without a trusted proxy every request counts against one address', async () => {
    deps.limiter = createLimiter(1, 60_000, () => NOW);
    assert.equal((await send(channelBody(), {}, { 'x-forwarded-for': '203.0.113.1' })).status, 200);
    assert.equal((await send(channelBody(), {}, { 'x-forwarded-for': '203.0.113.2' })).status, 429);
  });
});

describe('a verified delivery', () => {
  test('is recorded and answered with duplicate false', async () => {
    const response = await send(channelBody({ reasonCode: 'CHANNEL_009' }), { id: 'msg_a' });
    assert.equal(response.status, 200);
    assert.deepEqual(await json(response), { ok: true, duplicate: false });
    const [stored] = await store.list(10);
    assert.equal(stored?.webhookId, 'msg_a');
    assert.equal(stored?.receivedAt, '2026-12-01T12:00:00.000Z');
    assert.equal(stored?.event.event, 'channel.submitted');
    assert.equal(stored?.event.status, 'PENDING_REVIEW');
    assert.equal(stored?.event.country, 'US');
  });

  test('the same webhook id is recorded once however often it is retried', async () => {
    const body = channelBody();
    const first = await json(await send(body, { id: 'msg_dup' }));
    const second = await json(await send(body, { id: 'msg_dup' }));
    const third = await json(await send(body, { id: 'msg_dup' }));
    assert.equal(first.duplicate, false);
    assert.equal(second.duplicate, true);
    assert.equal(third.duplicate, true);
    assert.equal((await store.list(10)).length, 1);
  });

  test('a duplicate still gets 200, so Sent does not retry it', async () => {
    await send(channelBody(), { id: 'msg_dup' });
    assert.equal((await send(channelBody(), { id: 'msg_dup' })).status, 200);
  });

  test('two events with two ids are two records, newest first', async () => {
    await send(channelBody({ event: 'channel.submitted' }), { id: 'msg_1' });
    await send(channelBody({ event: 'channel.approved', status: 'PROVISIONING', reasonCode: 'CHANNEL_010' }), { id: 'msg_2' });
    assert.deepEqual((await store.list(10)).map((entry) => entry.event.event), ['channel.approved', 'channel.submitted']);
  });

  test('the stored event is redacted: no tax id, no street, no contact', async () => {
    await send(channelBody());
    const text = JSON.stringify(await store.list(10));
    for (const secretText of ['12-3456789', 'Juniper Lane', 'dana@', 'Juniper Home Services LLC']) assert.ok(!text.includes(secretText), secretText);
    const [stored] = await store.list(10);
    assert.deepEqual(stored?.event.compliance, { brand: { business_name: 'Juniper Home Services', inherit: false, vetting: { score: 78, status: 'ACTIVE' } } });
  });

  test('an event without a brand is stored with no compliance', async () => {
    await send(channelBody({ compliance: null }));
    assert.equal((await store.list(1))[0]?.event.compliance, null);
    await send(channelBody({ compliance: { campaigns: [{ id: 'c1', description: 'private words' }] } }), { id: 'other' });
    assert.equal((await store.list(1))[0]?.event.compliance, null);
  });

  test('a channel event for any market is stored, not only US TEN_DLC', async () => {
    await send(channelBody({ country: 'GB', numberType: 'ALPHANUMERIC' }));
    assert.equal((await store.list(1))[0]?.event.country, 'GB');
  });

  test('a rotated secret still verifies: any configured secret is accepted', async () => {
    const next = makeSecret();
    deps.secrets = [next, secret];
    assert.equal((await send(channelBody(), { id: 'msg_rot' })).status, 200);
    const signed = signedRequest(channelBody(), next, { timestamp: nowSeconds, id: 'msg_rot2' });
    assert.equal((await receiveWebhook(signed, deps)).status, 200);
  });

  test('uses its own clock for the window and for the record', async () => {
    deps.now = () => NOW + 10 * 60_000;
    assert.equal((await send(channelBody())).status, 401);
  });

  test('works with the real clock when none is injected', async () => {
    const { now: _now, ...rest } = deps;
    const request = signedRequest(channelBody(), secret);
    const response = await receiveWebhook(request, rest);
    assert.equal(response.status, 200);
    assert.ok(Math.abs(Date.parse((await store.list(1))[0]?.receivedAt ?? '') - Date.now()) < 5000);
  });
});

describe('what is acknowledged and ignored', () => {
  test('an event of another family is answered 200 and not stored', async () => {
    const body = JSON.stringify({ field: 'messages', event: 'message.delivered', timestamp: '2026-12-01T12:00:00.000Z', payload: { status: 'DELIVERED' } });
    const response = await send(body);
    assert.equal(response.status, 200);
    assert.deepEqual(await json(response), { ok: true, ignored: 'not a channel event' });
    assert.deepEqual(await store.list(10), []);
  });

  test('a channel event with no event name or time is ignored', async () => {
    assert.equal((await json(await send(JSON.stringify({ field: 'channel', payload: {} })))).ignored, 'not a channel event');
    assert.equal((await json(await send(JSON.stringify({ field: 'channel', event: 'channel.submitted', timestamp: 'yesterday', payload: {} })))).ignored, 'not a channel event');
    assert.deepEqual(await store.list(10), []);
  });

  test('a signed body that is not JSON is acknowledged and ignored', async () => {
    const response = await send('not json at all');
    assert.equal(response.status, 200);
    assert.deepEqual(await json(response), { ok: true, ignored: 'not json' });
  });

  test('JSON that is not an object is ignored', async () => {
    assert.equal((await json(await send('[1,2]'))).ignored, 'not a channel event');
    assert.equal((await json(await send('null'))).ignored, 'not a channel event');
  });
});

describe('version 1 deliveries', () => {
  test('are deduplicated by a hash of the signed body, so a replay with a changed x-webhook-event-id is a duplicate', async () => {
    const body = channelBody();
    const sendV1 = (eventId?: string) => send(body, { version: 1, id: 'endpoint-1', eventId });
    assert.equal((await json(await sendV1('evt_1'))).duplicate, false);
    assert.equal((await json(await sendV1('evt_1'))).duplicate, true);
    assert.equal((await json(await sendV1('evt_forged'))).duplicate, true);
    assert.equal((await json(await sendV1())).duplicate, true);
    const stored = await store.list(10);
    assert.equal(stored.length, 1);
    assert.match(stored[0]?.webhookId ?? '', /^v1:[0-9a-f]{64}$/);
  });

  test('two different bodies with the same x-webhook-event-id are two events', async () => {
    const first = channelBody({ event: 'channel.submitted', status: 'PENDING_REVIEW' });
    const second = channelBody({ event: 'channel.approved', status: 'PROVISIONING' });
    assert.equal((await json(await send(first, { version: 1, id: 'endpoint-1', eventId: 'evt_same' }))).duplicate, false);
    assert.equal((await json(await send(second, { version: 1, id: 'endpoint-1', eventId: 'evt_same' }))).duplicate, false);
    assert.equal((await store.list(10)).length, 2);
  });

  test('without an event id header it is accepted, because the key does not come from that header', async () => {
    const answer = await send(channelBody(), { version: 1, id: 'endpoint-1' });
    assert.equal(answer.status, 200);
    assert.deepEqual(await json(answer), { ok: true, duplicate: false });
    assert.equal((await store.list(10)).length, 1);
  });

  test('a version 2 delivery ignores x-webhook-event-id', async () => {
    await send(channelBody(), { id: 'msg_v2', eventId: 'evt_x' });
    assert.equal((await store.list(10))[0]?.webhookId, 'msg_v2');
  });

  test('a version 1 signature is checked like a version 2 one', async () => {
    const body = channelBody();
    const request = new Request('http://console.test/webhooks/sent', {
      method: 'POST',
      body,
      headers: { 'x-webhook-id': 'endpoint-1', 'x-webhook-timestamp': String(nowSeconds), 'x-webhook-signature': signPayload(body, 'endpoint-1', String(nowSeconds), makeSecret()) },
    });
    assert.equal((await receiveWebhook(request, deps)).status, 401);
  });
});
