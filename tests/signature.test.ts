import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { describe, test } from 'node:test';
import { DEFAULT_TOLERANCE_SECONDS, readWebhookHeaders, signPayload, verifyWebhook } from '../src/signature';
import { makeSecret } from './helpers';

const NOW = 1_800_000_000;
const BODY = '{"field":"channel","event":"channel.submitted"}';
const ID = 'msg_2KWPBgLlAfxdpx2AI54pPJ85f4W';

const headersOf = (entries: Record<string, string>): Headers => new Headers(entries);
const v2 = (secret: string, options: { body?: string; id?: string; timestamp?: number; signature?: string } = {}): Headers => {
  const id = options.id ?? ID;
  const timestamp = String(options.timestamp ?? NOW);
  return headersOf({ 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': options.signature ?? signPayload(options.body ?? BODY, id, timestamp, secret) });
};
const v1 = (secret: string, timestamp = NOW): Headers => headersOf({ 'x-webhook-id': ID, 'x-webhook-timestamp': String(timestamp), 'x-webhook-signature': signPayload(BODY, ID, String(timestamp), secret) });
const verify = (headers: Headers, secrets: string[], at = NOW, extra: { toleranceSeconds?: number; body?: string } = {}) => verifyWebhook(Buffer.from(extra.body ?? BODY), headers, secrets, { nowSeconds: at, toleranceSeconds: extra.toleranceSeconds });

describe('signPayload', () => {
  test('matches the Standard Webhooks test vector', () => {
    const secret = ['whsec', 'MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw'].join('_');
    assert.equal(signPayload('{"test": 2432232314}', 'msg_p5jXN8AQM9LWM0D4loKWxJek', '1614265330', secret), 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=');
  });

  test('is HMAC-SHA256 over id.timestamp.body with the decoded secret, as v1,base64', () => {
    const secret = makeSecret();
    const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
    const expected = createHmac('sha256', key).update(`${ID}.${NOW}.${BODY}`).digest('base64');
    assert.equal(signPayload(BODY, ID, String(NOW), secret), `v1,${expected}`);
  });

  test('the prefix is optional and spaces around the secret are ignored', () => {
    const secret = makeSecret();
    const bare = secret.slice('whsec_'.length);
    assert.equal(signPayload(BODY, ID, '1', bare), signPayload(BODY, ID, '1', secret));
    assert.equal(signPayload(BODY, ID, '1', `  ${secret}\n`), signPayload(BODY, ID, '1', secret));
  });

  test('text and bytes of the same body sign the same', () => {
    const secret = makeSecret();
    assert.equal(signPayload(Buffer.from(BODY), ID, '1', secret), signPayload(BODY, ID, '1', secret));
  });

  test('every part of the input changes the signature', () => {
    const secret = makeSecret();
    const base = signPayload(BODY, ID, '1', secret);
    for (const other of [signPayload(`${BODY} `, ID, '1', secret), signPayload(BODY, `${ID}x`, '1', secret), signPayload(BODY, ID, '2', secret), signPayload(BODY, ID, '1', makeSecret())]) assert.notEqual(other, base);
  });

  test('binary bytes that are not text are signed as they are', () => {
    const secret = makeSecret();
    const bytes = Uint8Array.from([0xff, 0xfe, 0x00, 0x7b]);
    assert.notEqual(signPayload(bytes, ID, '1', secret), signPayload(Buffer.from(bytes.toString()), ID, '1', secret));
    assert.match(signPayload(bytes, ID, '1', secret), /^v1,[A-Za-z0-9+/]+=*$/);
  });
});

describe('readWebhookHeaders', () => {
  test('reads version 2', () => {
    const found = readWebhookHeaders(v2(makeSecret()));
    assert.equal(found?.version, 2);
    assert.equal(found?.signedId, ID);
    assert.equal(found?.timestamp, String(NOW));
  });

  test('reads version 1', () => {
    const found = readWebhookHeaders(v1(makeSecret()));
    assert.equal(found?.version, 1);
    assert.equal(found?.signedId, ID);
  });

  test('version 2 wins when both sets are present', () => {
    const headers = v2(makeSecret());
    headers.set('x-webhook-id', 'legacy');
    headers.set('x-webhook-timestamp', '1');
    headers.set('x-webhook-signature', 'v1,x');
    assert.equal(readWebhookHeaders(headers)?.version, 2);
  });

  test('an incomplete version 2 set falls back to a complete version 1 set', () => {
    const headers = v1(makeSecret());
    headers.set('webhook-id', ID);
    assert.equal(readWebhookHeaders(headers)?.version, 1);
  });

  test('null when neither set is complete, or a value is blank', () => {
    assert.equal(readWebhookHeaders(new Headers()), null);
    assert.equal(readWebhookHeaders(headersOf({ 'webhook-id': ID, 'webhook-timestamp': String(NOW) })), null);
    assert.equal(readWebhookHeaders(headersOf({ 'webhook-id': ID, 'webhook-timestamp': '  ', 'webhook-signature': 'v1,x' })), null);
  });

  test('header names are not case sensitive and values are trimmed', () => {
    const found = readWebhookHeaders(headersOf({ 'Webhook-Id': ` ${ID} `, 'WEBHOOK-TIMESTAMP': ` ${NOW} `, 'Webhook-Signature': ' v1,abc ' }));
    assert.deepEqual(found, { version: 2, signedId: ID, timestamp: String(NOW), signature: 'v1,abc' });
  });
});

describe('verifyWebhook', () => {
  const secret = makeSecret();

  test('accepts a version 2 delivery', () => {
    const result = verify(v2(secret), [secret]);
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.headers.version, 2);
  });

  test('accepts a version 1 delivery signed over x-webhook-id', () => {
    const result = verify(v1(secret), [secret]);
    assert.equal(result.ok, true);
    if (result.ok) assert.equal(result.headers.version, 1);
  });

  test('a tampered body is a mismatch', () => {
    assert.deepEqual(verify(v2(secret), [secret], NOW, { body: `${BODY} ` }), { ok: false, reason: 'mismatch' });
    assert.deepEqual(verify(v2(secret), [secret], NOW, { body: BODY.replace('submitted', 'approved') }), { ok: false, reason: 'mismatch' });
  });

  test('re-encoding the JSON is a mismatch, because the bytes are what is signed', () => {
    const spaced = JSON.stringify(JSON.parse(BODY), null, 1);
    assert.deepEqual(verify(v2(secret), [secret], NOW, { body: spaced }), { ok: false, reason: 'mismatch' });
  });

  test('a tampered id or timestamp is a mismatch', () => {
    const headers = v2(secret);
    headers.set('webhook-id', `${ID}x`);
    assert.equal(verify(headers, [secret]).ok, false);
    const later = v2(secret);
    later.set('webhook-timestamp', String(NOW + 1));
    assert.equal(verify(later, [secret], NOW + 1).ok, false);
  });

  test('another secret is a mismatch', () => {
    assert.deepEqual(verify(v2(secret), [makeSecret()]), { ok: false, reason: 'mismatch' });
  });

  test('a signature in another scheme is a mismatch', () => {
    const headers = v2(secret);
    headers.set('webhook-signature', headers.get('webhook-signature')?.replace('v1,', 'v2,') ?? '');
    assert.equal(verify(headers, [secret]).ok, false);
  });

  test('no secret, an empty secret or a blank one is no_secret', () => {
    assert.deepEqual(verify(v2(secret), []), { ok: false, reason: 'no_secret' });
    assert.deepEqual(verify(v2(secret), ['', '   ']), { ok: false, reason: 'no_secret' });
  });

  test('missing headers', () => {
    assert.deepEqual(verify(new Headers(), [secret]), { ok: false, reason: 'missing_headers' });
    const headers = v2(secret);
    headers.delete('webhook-signature');
    assert.deepEqual(verify(headers, [secret]), { ok: false, reason: 'missing_headers' });
    const noId = v2(secret);
    noId.delete('webhook-id');
    assert.deepEqual(verify(noId, [secret]), { ok: false, reason: 'missing_headers' });
  });

  for (const bad of ['abc', '12ab', '1.5', '-5', '1e9', '1234567890123']) {
    test(`timestamp ${JSON.stringify(bad)} is bad_timestamp`, () => {
      const headers = v2(secret);
      headers.set('webhook-timestamp', bad);
      assert.deepEqual(verify(headers, [secret]), { ok: false, reason: 'bad_timestamp' });
    });
  }

  test('the order of the checks: secrets, headers, timestamp, window, signature', () => {
    const headers = v2(secret);
    headers.set('webhook-timestamp', 'abc');
    assert.equal((verify(headers, []) as { reason: string }).reason, 'no_secret');
    assert.equal((verify(headers, [secret]) as { reason: string }).reason, 'bad_timestamp');
  });
});

describe('the replay window', () => {
  const secret = makeSecret();

  test('the default is 300 seconds', () => {
    assert.equal(DEFAULT_TOLERANCE_SECONDS, 300);
  });

  test('a delivery 300 seconds old or ahead is accepted', () => {
    assert.equal(verify(v2(secret, { timestamp: NOW - 300 }), [secret]).ok, true);
    assert.equal(verify(v2(secret, { timestamp: NOW + 300 }), [secret]).ok, true);
  });

  test('301 seconds old or ahead is stale', () => {
    assert.deepEqual(verify(v2(secret, { timestamp: NOW - 301 }), [secret]), { ok: false, reason: 'stale' });
    assert.deepEqual(verify(v2(secret, { timestamp: NOW + 301 }), [secret]), { ok: false, reason: 'stale' });
  });

  test('a stale delivery with a valid signature is still refused', () => {
    const old = verify(v2(secret, { timestamp: NOW - 3600 }), [secret]);
    assert.deepEqual(old, { ok: false, reason: 'stale' });
  });

  test('the window can be narrowed or widened', () => {
    assert.equal(verify(v2(secret, { timestamp: NOW - 61 }), [secret], NOW, { toleranceSeconds: 60 }).ok, false);
    assert.equal(verify(v2(secret, { timestamp: NOW - 60 }), [secret], NOW, { toleranceSeconds: 60 }).ok, true);
    assert.equal(verify(v2(secret, { timestamp: NOW - 3600 }), [secret], NOW, { toleranceSeconds: 7200 }).ok, true);
  });

  test('uses the clock when no time is given', () => {
    const now = Math.floor(Date.now() / 1000);
    assert.equal(verifyWebhook(Buffer.from(BODY), v2(secret, { timestamp: now }), [secret]).ok, true);
    assert.equal(verifyWebhook(Buffer.from(BODY), v2(secret, { timestamp: now - 1000 }), [secret]).ok, false);
  });
});

describe('several signatures and several secrets', () => {
  const current = makeSecret();
  const retired = makeSecret();

  test('a header with the old and the new signature is valid for either secret', () => {
    const signature = `${signPayload(BODY, ID, String(NOW), retired)} ${signPayload(BODY, ID, String(NOW), current)}`;
    const headers = v2(current, { signature });
    assert.equal(verify(headers, [current]).ok, true);
    assert.equal(verify(headers, [retired]).ok, true);
    assert.equal(verify(headers, [makeSecret()]).ok, false);
  });

  test('a list of secrets accepts a delivery signed with any one of them', () => {
    assert.equal(verify(v2(retired), [current, retired]).ok, true);
    assert.equal(verify(v2(current), [current, retired]).ok, true);
    assert.equal(verify(v2(makeSecret()), [current, retired]).ok, false);
  });

  test('a bad signature next to a good one does not matter, wherever it stands', () => {
    const good = signPayload(BODY, ID, String(NOW), current);
    assert.equal(verify(v2(current, { signature: `v1,AAAA ${good}` }), [current]).ok, true);
    assert.equal(verify(v2(current, { signature: `${good} v1,AAAA` }), [current]).ok, true);
  });

  test('only the first ten signatures are tried', () => {
    const good = signPayload(BODY, ID, String(NOW), current);
    const junk = Array.from({ length: 10 }, (_, i) => `v1,junk${i}`);
    assert.equal(verify(v2(current, { signature: [...junk.slice(0, 9), good].join(' ') }), [current]).ok, true);
    assert.equal(verify(v2(current, { signature: [...junk, good].join(' ') }), [current]).ok, false);
  });

  test('tabs and several spaces separate signatures', () => {
    const good = signPayload(BODY, ID, String(NOW), current);
    assert.equal(verify(v2(current, { signature: `v1,junk \t  ${good}` }), [current]).ok, true);
  });

  test('a blank secret in the list is skipped', () => {
    assert.equal(verify(v2(current), ['', current]).ok, true);
  });

  test('a signature of the wrong length is a mismatch, not an error', () => {
    assert.deepEqual(verify(v2(current, { signature: 'v1,x' }), [current]), { ok: false, reason: 'mismatch' });
    assert.deepEqual(verify(v2(current, { signature: `${signPayload(BODY, ID, String(NOW), current)}AA` }), [current]), { ok: false, reason: 'mismatch' });
  });
});
