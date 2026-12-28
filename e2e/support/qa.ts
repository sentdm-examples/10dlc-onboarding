// Helpers of the journey specs that were written independently of the first suite: they reset the mock themselves and fail a test on any console problem.
import { randomInt } from 'node:crypto';
import { expect, type Page, test as base } from '@playwright/test';
import { createHmac, randomUUID } from 'node:crypto';

import { APP_URL, CONSOLE_PASSWORD, MOCK_URL, PASSWORD_APP_URL, READONLY_APP_URL, SESSION_SECRET as SESSION, WEBHOOK_SECRET } from './env';

export const APP = APP_URL;
export const MOCK = MOCK_URL;
export const RO_APP = READONLY_APP_URL;
export const PW_APP = PASSWORD_APP_URL;
export const SECRET = WEBHOOK_SECRET;
export const PASSWORD = CONSOLE_PASSWORD;
export const SESSION_SECRET = SESSION;
export const PROFILE = {
  maple: 'e0000001-0000-4000-8000-000000000000',
  juniper: 'e0000002-0000-4000-8000-000000000000',
  harbor: 'e0000003-0000-4000-8000-000000000000',
  cedar: 'e0000004-0000-4000-8000-000000000000',
  lantern: 'e0000005-0000-4000-8000-000000000000',
  birch: 'e0000006-0000-4000-8000-000000000000',
  alder: 'e0000007-0000-4000-8000-000000000000',
  fern: 'e0000008-0000-4000-8000-000000000000',
} as const;

const noise = /^Failed to load resource/;
export const test = base.extend<{ problems: string[]; allow: RegExp[] }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures a function needs from an object pattern, and this one needs none.
  allow: async ({}, use) => { await use([]); },
  // biome-ignore lint/correctness/noEmptyPattern: as above.
  extraHTTPHeaders: async ({}, use) => {
    await use({ 'x-forwarded-for': `10.${randomInt(1, 255)}.${randomInt(1, 255)}.${randomInt(1, 255)}` });
  },
  problems: [
    async ({ page, allow }, use) => {
      const found: string[] = [];
      page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !noise.test(m.text())) found.push(`console ${m.type()}: ${m.text()}`); });
      page.on('pageerror', (e) => found.push(`pageerror: ${e.message}`));
      page.on('response', (r) => { if (r.status() >= 500) found.push(`${r.status()} ${r.url()}`); });
      page.on('requestfailed', (r) => { if (!/net::ERR_ABORTED|NS_BINDING_ABORTED|cancelled|Load request cancelled/i.test(r.failure()?.errorText ?? '')) found.push(`requestfailed ${r.url()} ${r.failure()?.errorText}`); });
      await use(found);
      expect(found.filter((x) => !allow.some((a) => a.test(x))), 'console problems').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export async function reset(page: Page, app = APP) {
  const r = await page.request.post(`${app}/api/mock/reset`, { data: {} });
  expect(r.status()).toBe(200);
}
export async function mockState(page: Page, mock = MOCK) {
  return (await (await page.request.get(`${mock}/__mock/state`)).json()) as { owners: { profileId: string | null; name: string; scenario: string; status: string | null; reasonCode: string | null; campaigns: { id: string; status: string; filed: boolean }[] }[] };
}
export async function mockRequests(page: Page, mock = MOCK) {
  return (await (await page.request.get(`${mock}/__mock/requests`)).json()) as { method: string; path: string; sandbox: boolean; body: unknown; status: number; profileId: string | null; headers?: Record<string, string> }[];
}
export const sign = (body: string, o: { id?: string; ts?: number; secret?: string } = {}) => {
  const id = o.id ?? `msg_${randomUUID()}`;
  const ts = String(o.ts ?? Math.floor(Date.now() / 1000));
  const key = Buffer.from((o.secret ?? SECRET).replace(/^whsec_/, ''), 'base64');
  const sig = `v1,${createHmac('sha256', key).update(`${id}.${ts}.`).update(body).digest('base64')}`;
  return { id, headers: { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': ts, 'webhook-signature': sig } };
};
export const channelBody = (o: { event?: string; status?: string; rc?: string; reason?: string; country?: string; at?: Date } = {}) => {
  const at = (o.at ?? new Date()).toISOString();
  return JSON.stringify({ field: 'channel', event: o.event ?? 'channel.submitted', timestamp: at, request_id: 'req_x', payload: { channel: 'sms', status: o.status ?? 'PENDING_REVIEW', account_id: 'aaaaaaaa-1111-4222-8333-444444444444', country: o.country ?? 'US', number_type: 'TEN_DLC', reason_code: o.rc ?? 'CHANNEL_009', reason: o.reason ?? 'In review.', updated_at: at } });
};
export const noHScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
export async function openPanel(page: Page) {
  const panel = page.getByTestId('mock-panel');
  if ((await panel.getAttribute('open')) === null) await panel.locator('summary').click();
  return panel;
}
export const STEP = { identity: 'Business identity', brand: 'Brand', useCase: 'Campaign use case', samples: 'Sample messages', consent: 'Consent and replies', review: 'Review' } as const;
export async function goStep(page: Page, title: string) {
  await page.getByRole('navigation', { name: 'Steps' }).getByRole('button', { name: title, exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: new RegExp(`^\\d\\. ${title}$`) })).toBeVisible();
}
export const f = (page: Page, label: string) => page.getByLabel(new RegExp(`^${label}( required)?$`));
export async function ready(page: Page) { await expect(page.locator('footer.foot p')).not.toHaveText(''); }
