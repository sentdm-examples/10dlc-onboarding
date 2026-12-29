import { randomBytes } from 'node:crypto';
import { MOCK_KEY, PROFILE, WEBHOOK_SECRET } from '../support/env';
import { expect, test } from '../support/test';
import { channelBody, sign } from '../support/webhook';

// What the console refuses: a request from another site, a webhook that is not signed by Sent, a replay, and any way for the key to reach a browser.

test('a state changing request from another site is refused, and the same request from this site is not', async ({ page, demo }) => {
  const foreign = { origin: 'https://evil.example.com' };
  for (const [method, path, data] of [
    ['POST', '/api/mock/advance', {}],
    ['POST', '/api/register', { profileId: PROFILE.birch }],
    ['PATCH', `/api/campaigns/${PROFILE.harbor}`, { edited: {} }],
    ['POST', '/api/validate', { brand: {}, campaign: {} }],
  ] as const) {
    const answer = await page.request.fetch(path, { method, headers: foreign, data });
    expect(answer.status(), `${method} ${path}`).toBe(403);
    expect(await answer.json()).toEqual({ error: 'The request came from another site.' });
  }
  // Nothing reached the mock.
  expect(await demo.mockRequests()).toEqual([]);
  const own = await page.request.post('/api/validate', { headers: { origin: demo.baseURL }, data: { brand: {}, campaign: {} } });
  expect(own.status()).toBe(200);
});

test('an unsigned, a badly signed, a stale and a tampered webhook all get the same 401', async ({ page, demo }) => {
  const body = channelBody({ accountId: 'cccccccc-1111-4222-8333-444444444444' });
  const answers: { status: number; text: string }[] = [];
  const post = async (headers: Record<string, string>, data: Buffer | string) => {
    const answer = await page.request.post('/webhooks/sent', { headers, data });
    answers.push({ status: answer.status(), text: await answer.text() });
  };
  await post({ 'content-type': 'application/json' }, body);
  const good = sign(body);
  await post({ ...good.headers, 'webhook-signature': `v1,${Buffer.from('not the signature').toString('base64')}` }, good.data);
  await post(sign(body, { secret: `${'whsec'}_${Buffer.from('another secret').toString('base64')}` }).headers, good.data);
  const stale = sign(body, { timestamp: Math.floor(Date.now() / 1000) - 3600 });
  await post(stale.headers, stale.data);
  const future = sign(body, { timestamp: Math.floor(Date.now() / 1000) + 3600 });
  await post(future.headers, future.data);
  await post(good.headers, `${body} `);
  await post({ 'content-type': 'application/json', 'webhook-id': 'msg_1', 'webhook-timestamp': 'yesterday', 'webhook-signature': 'v1,AAAA' }, body);
  expect(answers).toHaveLength(7);
  for (const answer of answers) expect(answer).toEqual({ status: 401, text: JSON.stringify({ error: 'The signature is not valid.' }) });
  await demo.open('/activity');
  await expect(page.getByTestId('event-row').filter({ hasText: 'cccccccc' })).toHaveCount(0);
});

test('a webhook signed with the secret of the endpoint is accepted, and one from five minutes ago still is', async ({ page, demo }) => {
  const id = `${randomBytes(4).toString('hex')}-1111-4222-8333-444444444444`;
  const fresh = sign(channelBody({ accountId: id }));
  const accepted = await page.request.post('/webhooks/sent', { headers: fresh.headers, data: fresh.data });
  expect(accepted.status()).toBe(200);
  expect(await accepted.json()).toEqual({ ok: true, duplicate: false });
  const recent = sign(channelBody({ accountId: id, event: 'channel.changes_requested', status: 'ACTION_NEEDED', reasonCode: 'CHANNEL_002', reason: 'A reviewer asked for a change.' }), { timestamp: Math.floor(Date.now() / 1000) - 240 });
  expect((await page.request.post('/webhooks/sent', { headers: recent.headers, data: recent.data })).status()).toBe(200);
  await demo.open('/activity');
  await expect(page.getByTestId('event-row').filter({ hasText: id.slice(0, 8) })).toHaveCount(2);
  // The version 1 header names are read as well.
  const v1 = sign(channelBody({ accountId: id, event: 'channel.approved', status: 'PROVISIONING', reasonCode: 'CHANNEL_010' }));
  const headers = { 'content-type': 'application/json', 'x-webhook-id': v1.id, 'x-webhook-timestamp': v1.headers['webhook-timestamp'] as string, 'x-webhook-signature': v1.headers['webhook-signature'] as string, 'x-webhook-event-id': 'evt_one' };
  expect((await page.request.post('/webhooks/sent', { headers, data: v1.data })).status()).toBe(200);
  const retry = await page.request.post('/webhooks/sent', { headers: { ...headers, 'x-webhook-id': 'wh_other' }, data: v1.data });
  expect(retry.status()).toBe(401);
});

test('the session never holds the key, a secret or a password, and every page carries a policy that forbids framing', async ({ page, demo }) => {
  const answer = await page.request.get('/api/session');
  expect(answer.status()).toBe(200);
  const text = await answer.text();
  expect(text).not.toContain(MOCK_KEY);
  expect(text).not.toContain(WEBHOOK_SECRET);
  expect(text).not.toMatch(/whsec|api.?key|secret|password/i);
  const body = JSON.parse(text) as Record<string, unknown>;
  expect(Object.keys(body).sort()).toEqual(['authRequired', 'locked', 'mockControls', 'mode', 'name', 'readOnly', 'sandbox', 'sandboxWrites', 'signedIn', 'store', 'webhookConfigured', 'webhookUrl', 'writes']);
  expect(body.mode).toBe('demo');
  expect(body.writes).toBe(true);
  expect(answer.headers()['cache-control']).toBe('no-store');
  // The same holds for what the console answers about the board and the campaigns.
  for (const path of ['/api/board', '/api/profiles', `/api/market?profile=${PROFILE.harbor}`, '/api/events', '/api/catalog?country=US']) {
    const read = await (await page.request.get(path)).text();
    expect(read, path).not.toContain(MOCK_KEY);
    expect(read, path).not.toContain(WEBHOOK_SECRET);
  }

  // Every page carries a policy that forbids framing and loads nothing from elsewhere.
  for (const path of ['/', '/onboard', '/checklist', '/campaigns', '/activity', '/api/session', '/healthz']) {
    const answer = await page.request.get(path);
    const headers = answer.headers();
    const policy = headers['content-security-policy'] ?? '';
    expect(policy, path).toContain("frame-ancestors 'none'");
    expect(policy, path).toContain("default-src 'self'");
    expect(policy, path).toContain("object-src 'none'");
    expect(policy, path).toContain("base-uri 'self'");
    expect(policy, path).not.toMatch(/https?:\/\//);
    expect(headers['x-frame-options'], path).toBe('DENY');
    expect(headers['x-content-type-options'], path).toBe('nosniff');
    expect(headers['referrer-policy'], path).toBe('strict-origin-when-cross-origin');
    expect(headers['x-powered-by'], path).toBeUndefined();
  }
  // The pages do load: nothing in them is blocked by the policy.
  const blocked: string[] = [];
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) blocked.push(message.text());
  });
  for (const path of ['/', '/onboard?sample=1', '/checklist', '/campaigns', '/activity']) await demo.open(path);
  expect(blocked).toEqual([]);
});

test('no page, script or answer of the console carries the key or the signing secret', async ({ page, demo }) => {
  const seen: { url: string; text: string }[] = [];
  page.on('response', async (response) => {
    const type = response.headers()['content-type'] ?? '';
    if (/json|html|javascript|text/.test(type)) seen.push({ url: response.url(), text: await response.text().catch(() => '') });
  });
  for (const path of ['/', '/onboard?sample=1', '/checklist', '/campaigns', '/activity']) await demo.open(path);
  await page.getByTestId('review').count();
  expect(seen.length).toBeGreaterThan(10);
  const phrase = Buffer.from(WEBHOOK_SECRET.replace(/^whsec_/, ''), 'base64').toString('utf8');
  const secretBody = WEBHOOK_SECRET.slice('whsec_'.length);
  for (const { url, text } of seen) {
    expect(text, url).not.toContain(MOCK_KEY);
    expect(text, url).not.toContain(secretBody);
    expect(text, url).not.toContain(phrase);
    expect(text, url).not.toMatch(/whsec_[A-Za-z0-9+/=]{12,}/);
  }
  const storage = await page.evaluate(() => JSON.stringify({ ...window.sessionStorage, ...window.localStorage }) + document.cookie);
  expect(storage).not.toContain('mock_key');
});

test('the thirty first write in a minute from one address is refused with a wait time, and odd input gets a plain 400', async ({ page }) => {
  let refused = 0;
  let retryAfter = '';
  for (let attempt = 0; attempt < 40 && refused === 0; attempt++) {
    const answer = await page.request.post('/api/register', { data: {} });
    if (answer.status() === 429) {
      refused = attempt + 1;
      retryAfter = answer.headers()['retry-after'] ?? '';
      expect(((await answer.json()) as { error: string }).error).toMatch(/^Too many requests\. Try again in (\d+ seconds?|1 minute)\.$/);
    } else {
      expect(answer.status()).toBe(422);
    }
  }
  // The reset of this test used one write already.
  expect(refused).toBe(30);
  expect(Number(retryAfter)).toBeGreaterThan(0);
  expect(Number(retryAfter)).toBeLessThanOrEqual(60);
  // A read from the same address is counted apart and still answers.
  expect((await page.request.get('/api/session')).status()).toBe(200);

  // Input the console does not expect is refused with a plain 400.
  const odd = await page.request.post('/api/validate', { data: { campaign: { not_a_field: 'x' } } });
  expect(odd.status()).toBe(400);
  expect(await odd.json()).toEqual({ error: 'campaign.not_a_field is not a campaign field.' });
  const broken = await page.request.post('/api/validate', { headers: { 'content-type': 'application/json' }, data: Buffer.from('{"brand":') });
  expect(broken.status()).toBe(400);
  const profile = await page.request.get('/api/market?profile=not-an-id');
  expect(profile.status()).toBe(400);
  expect((await page.request.get('/api/nothing')).status()).toBe(404);
  expect((await page.request.put('/api/session', { data: {} })).status()).toBe(405);
  const large = await page.request.post('/api/validate', { data: { brand: { legal_name: 'x'.repeat(6000) } } });
  expect(large.status()).toBe(400);
});
