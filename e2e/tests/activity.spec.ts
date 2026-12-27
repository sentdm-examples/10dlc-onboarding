import { randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import { PROFILE } from '../support/env';
import { expect, test } from '../support/test';
import { channelBody, sign } from '../support/webhook';
import { sampleDraft } from '../../src/wizard';
import { normalizeBrand, normalizeCampaign } from '../../src/requests';

// The activity page: the signed channel events Sent posts to the console, kept once each, and the state they add up to.

const account = (): string => `${randomBytes(4).toString('hex')}-1111-4222-8333-444444444444`;

async function events(page: Page): Promise<{ webhookId: string; event: { accountId: string; event: string; status: string } }[]> {
  return ((await (await page.request.get('/api/events')).json()) as { events: never[] }).events;
}

test('a registration and each step of its review arrive as signed events', async ({ page, demo }) => {
  // The console keeps the events of every test in this run, so the test counts the ones it adds.
  const mine = async () => (await events(page)).filter((entry) => entry.event.accountId === PROFILE.birch).map((entry) => entry.event.event);
  const before = (await mine()).length;
  const sample = sampleDraft();
  const filed = await page.request.post('/api/register', { data: { brand: normalizeBrand(sample.brand), campaign: normalizeCampaign(sample.campaign), profileId: PROFILE.birch } });
  expect(filed.status()).toBe(202);
  await demo.advance(PROFILE.birch, 2);
  await expect.poll(async () => (await mine()).length).toBe(before + 3);
  expect((await mine()).slice(0, 3)).toEqual(['channel.activated', 'channel.approved', 'channel.submitted']);

  await demo.open('/activity');
  const rows = page.getByTestId('event-row').filter({ hasText: 'e0000006' });
  await expect(rows).toHaveCount(before + 3);
  await expect(rows.nth(0)).toContainText('Live');
  await expect(rows.nth(0)).toContainText('channel.activated');
  await expect(rows.nth(0)).toContainText('ACTIVE');
  await expect(rows.nth(1)).toContainText('Approved');
  await expect(rows.nth(1)).toContainText('PROVISIONING');
  await expect(rows.nth(2)).toContainText('Filed');
  await expect(rows.nth(2)).toContainText('PENDING_REVIEW');
  await expect(page.getByText('Events are accepted at')).toContainText('/webhooks/sent');
  // The console keeps no tax id, no street and no contact from the brand.
  expect(JSON.stringify(await events(page))).not.toMatch(/12-3456789|400 Juniper Lane|dana@/);
});

test('the state of a market is the one its newest event says, in whatever order they arrive', async ({ page, demo }) => {
  const id = account();
  const now = Date.now();
  const newer = sign(channelBody({ accountId: id, event: 'channel.activated', status: 'ACTIVE', reasonCode: '', reason: '', at: new Date(now) }));
  const older = sign(channelBody({ accountId: id, event: 'channel.submitted', status: 'PENDING_REVIEW', at: new Date(now - 3_600_000) }));
  expect((await page.request.post('/webhooks/sent', { headers: newer.headers, data: newer.data })).status()).toBe(200);
  expect((await page.request.post('/webhooks/sent', { headers: older.headers, data: older.data })).status()).toBe(200);

  await demo.open('/activity');
  const state = page.getByTestId('event-state').filter({ hasText: `Account ${id.slice(0, 8)}` });
  await expect(state).toHaveCount(1);
  await expect(state.getByTestId('state-status')).toHaveText('Active');
  await expect(state.getByTestId('stage')).toHaveText('Live');
  await expect(state).toContainText('US TEN_DLC');
  await expect(page.getByTestId('event-row').filter({ hasText: id.slice(0, 8) })).toHaveCount(2);
});

test('a delivery that arrives twice is recorded once, and an event that is not about registration is not kept', async ({ page, demo }) => {
  const id = account();
  const delivery = sign(channelBody({ accountId: id }));
  const first = await page.request.post('/webhooks/sent', { headers: delivery.headers, data: delivery.data });
  expect(first.status()).toBe(200);
  expect(await first.json()).toEqual({ ok: true, duplicate: false });
  const again = await page.request.post('/webhooks/sent', { headers: delivery.headers, data: delivery.data });
  expect(again.status()).toBe(200);
  expect(await again.json()).toEqual({ ok: true, duplicate: true });
  expect((await events(page)).filter((entry) => entry.webhookId === delivery.id)).toHaveLength(1);

  await demo.open('/activity');
  await expect(page.getByTestId('event-row').filter({ hasText: id.slice(0, 8) })).toHaveCount(1);

  // An event that is not about registration is accepted and not kept.
  const before = (await events(page)).length;
  const other = sign(JSON.stringify({ field: 'messages', event: 'message.delivered', timestamp: new Date().toISOString(), payload: { status: 'DELIVERED' } }));
  const answer = await page.request.post('/webhooks/sent', { headers: other.headers, data: other.data });
  expect(answer.status()).toBe(200);
  expect(await answer.json()).toEqual({ ok: true, ignored: 'not a channel event' });
  expect((await events(page)).length).toBe(before);
  await demo.open('/activity');
  await expect(page.getByRole('heading', { level: 2, name: 'Events, newest first' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Status changes Sent reported' })).toBeVisible();
});
