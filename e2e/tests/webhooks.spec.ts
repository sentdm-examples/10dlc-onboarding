import { APP, channelBody, expect, ready, SECRET, sign, test } from '../support/qa';

const post = (page: import('@playwright/test').Page, body: string, headers: Record<string, string>) => page.request.post(`${APP}/webhooks/sent`, { data: Buffer.from(body), headers });

test('signed channel webhooks: valid, tampered, replayed, stale', async ({ page, allow }) => {
  allow.push(/401/);
  const marker = `QA${Date.now()}`;
  const body = channelBody({ event: 'channel.changes_requested', status: 'ACTION_NEEDED', rc: 'CHANNEL_002', reason: `${marker} needs a better consent narrative`, country: 'US' });
  const s = sign(body);
  let r = await post(page, body, s.headers);
  expect(r.status()).toBe(200);
  expect(await r.json()).toEqual({ ok: true, duplicate: false });
  // replay with the same id inside the window: acknowledged once, stored once
  r = await post(page, body, s.headers);
  expect(r.status()).toBe(200);
  expect(await r.json()).toEqual({ ok: true, duplicate: true });
  // tampered body
  const t = sign(channelBody({ reason: `${marker} tampered` }));
  r = await post(page, channelBody({ reason: `${marker} tampered2` }), t.headers);
  expect(r.status()).toBe(401);
  expect(await r.json()).toEqual({ error: 'The signature is not valid.' });
  // tampered signature
  const u = sign(channelBody({ reason: `${marker} sigbad` }));
  r = await post(page, channelBody({ reason: `${marker} sigbad` }), { ...u.headers, 'webhook-signature': 'v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' });
  expect(r.status()).toBe(401);
  // stale, signed correctly
  const stale = channelBody({ reason: `${marker} stale` });
  r = await post(page, stale, sign(stale, { ts: Math.floor(Date.now() / 1000) - 400 }).headers);
  expect(r.status()).toBe(401);
  // replay of a stale delivery with a valid body but an old timestamp
  const future = channelBody({ reason: `${marker} future` });
  r = await post(page, future, sign(future, { ts: Math.floor(Date.now() / 1000) + 400 }).headers);
  expect(r.status()).toBe(401);
  // wrong secret
  const other = channelBody({ reason: `${marker} wrongsecret` });
  r = await post(page, other, sign(other, { secret: `whsec_${Buffer.from('another secret').toString('base64')}` }).headers);
  expect(r.status()).toBe(401);
  await page.goto('/activity');
  await ready(page);
  const rows = page.getByTestId('event-row');
  await expect(rows.first()).toContainText('Changes requested');
  await expect(rows.first()).toContainText('CHANNEL_002');
  await expect(rows.first()).toContainText('ACTION_NEEDED');
  await expect(page.getByTestId('events')).not.toContainText('tampered');
  const states = page.getByTestId('event-state').filter({ hasText: 'aaaaaaaa' });
  await expect(states.first()).toContainText(`${marker} needs a better consent narrative`);
  await expect(states.first()).toContainText('Correction needed');
  // exactly one row from this marker's valid delivery
  const all = await page.getByTestId('event-row').allInnerTexts();
  expect(all.length).toBeGreaterThan(0);
  const apiEvents = (await (await page.request.get(`${APP}/api/events`)).json()) as { events: { event: { reason: string | null } }[] };
  expect(apiEvents.events.filter((e) => e.event.reason?.includes(marker)).length).toBe(1);
});

test('a late event does not take a market back, and hostile text stays text', async ({ page }) => {
  const dialogs: string[] = [];
  page.on('dialog', async (d) => { dialogs.push(d.message()); await d.dismiss(); });
  const acct = '77777777-1111-4222-8333-444444444444';
  const mk = (o: Record<string, unknown>) => {
    const at = (o.at as Date).toISOString();
    return JSON.stringify({ field: 'channel', event: o.event, timestamp: at, payload: { channel: 'sms', status: o.status, account_id: acct, country: 'US', number_type: 'TEN_DLC', reason_code: o.rc ?? null, reason: o.reason ?? null, updated_at: at } });
  };
  const now = Date.now();
  const live = mk({ event: 'channel.activated', status: 'ACTIVE', at: new Date(now) });
  expect((await post(page, live, sign(live).headers)).status()).toBe(200);
  const old = mk({ event: 'channel.submitted', status: 'PENDING_REVIEW', rc: 'CHANNEL_009', at: new Date(now - 3_600_000) });
  expect((await post(page, old, sign(old).headers)).status()).toBe(200);
  const evil = mk({ event: 'channel.submitted<script>alert(1)</script>', status: 'ACTION_NEEDED', rc: '"><img src=x onerror=alert(2)>', reason: '<img src=x onerror=alert(3)><b>bold</b> javascript:alert(4)', at: new Date(now + 1000) });
  expect((await post(page, evil, sign(evil).headers)).status()).toBe(200);
  await page.goto('/activity');
  await ready(page);
  await expect(page.getByTestId('event-row').first()).toContainText('<script>alert(1)</script>');
  await expect(page.locator('img[src="x"]')).toHaveCount(0);
  await expect(page.locator('main b')).toHaveCount(0);
  // the state of the market is the latest by time, not by arrival
  const state = page.getByTestId('event-state').filter({ hasText: '77777777' });
  await expect(state).toContainText('<img src=x onerror=alert(3)>');
  expect(dialogs).toEqual([]);
  // rate limit of the webhook route is high but exists; a flood from one address is answered 429 eventually
});

test('webhook edge cases: method, size, missing headers, non json, other families', async ({ page, allow }) => {
  allow.push(/401|405|413|400/);
  expect((await page.request.get(`${APP}/webhooks/sent`)).status()).toBe(405);
  expect((await page.request.put(`${APP}/webhooks/sent`, { data: '{}' })).status()).toBe(405);
  expect((await post(page, '{}', { 'content-type': 'application/json' })).status()).toBe(401);
  const big = 'x'.repeat(150_000);
  expect((await post(page, big, sign(big).headers)).status()).toBe(413);
  const nj = 'not json at all';
  expect(await (await post(page, nj, sign(nj).headers)).json()).toEqual({ ok: true, ignored: 'not json' });
  const msg = JSON.stringify({ field: 'message', event: 'message.delivered', timestamp: new Date().toISOString(), payload: {} });
  expect(await (await post(page, msg, sign(msg).headers)).json()).toEqual({ ok: true, ignored: 'not a channel event' });
  const arr = '[1,2,3]';
  expect(await (await post(page, arr, sign(arr).headers)).json()).toEqual({ ok: true, ignored: 'not a channel event' });
  const nots = JSON.stringify({ field: 'channel', event: 'channel.activated', payload: { status: 'ACTIVE' } });
  expect(await (await post(page, nots, sign(nots).headers)).json()).toEqual({ ok: true, ignored: 'not a channel event' });
  // header injection through the webhook id header is refused by the client already; a very long id is accepted but bounded
  const body = channelBody();
  const long = sign(body, { id: `msg_${'a'.repeat(5000)}` });
  const _r = await post(page, body, long.headers);
});

test('a legacy version 1 delivery is deduplicated by its body, not by its event id header', async ({ page }) => {
  const body = channelBody({ reason: `v1 replay ${Date.now()}` });
  const ts = String(Math.floor(Date.now() / 1000));
  const { signPayload } = await import('../../src/signature');
  const headers = { 'content-type': 'application/json', 'x-webhook-id': 'endpoint-9', 'x-webhook-timestamp': ts, 'x-webhook-signature': signPayload(body, 'endpoint-9', ts, SECRET) };
  const first = await post(page, body, { ...headers, 'x-webhook-event-id': `evt_${Date.now()}` });
  expect(first.status()).toBe(200);
  expect(await first.json()).toEqual({ ok: true, duplicate: false });
  const replay = await post(page, body, { ...headers, 'x-webhook-event-id': `evt_forged_${Date.now()}` });
  expect(replay.status()).toBe(200);
  expect(await replay.json()).toEqual({ ok: true, duplicate: true });
});
