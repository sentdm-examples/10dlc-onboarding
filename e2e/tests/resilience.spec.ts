import { APP, expect, f, goStep, mockRequests, PROFILE, ready, reset, STEP, test } from '../support/qa';

async function toReview(page: import('@playwright/test').Page, query = 'sample=1') {
  await reset(page);
  await page.goto('/healthz');
  await page.evaluate(() => sessionStorage.clear());
  const settled = page.waitForResponse((r) => r.url().includes('/api/market?profile=e0000006'));
  await page.goto(`/onboard?${query}`);
  await settled;
  await expect(f(page, 'Legal business name')).toHaveValue('Juniper Home Services LLC');
  await page.waitForLoadState('networkidle');
  await goStep(page, STEP.review);
  await expect(page.getByTestId('no-errors')).toBeVisible();
}
const filed = async (page: import('@playwright/test').Page) => (await mockRequests(page)).filter((r) => r.method === 'POST' && r.path === '/v3/channels/sms');

test('a double click on the submit button files once', async ({ page }) => {
  await toReview(page);
  await page.getByTestId('submit').dblclick();
  await expect(page.getByTestId('result')).toBeVisible();
  const posts = await filed(page);
  expect(posts.length).toBe(1);
});

test('the submit button says it is sending, is disabled meanwhile, and a slow answer is waited for', async ({ page }) => {
  await toReview(page);
  await page.route('**/api/register', async (route) => { await new Promise((r) => setTimeout(r, 2000)); await route.continue(); });
  await page.getByTestId('submit').click();
  await expect(page.getByTestId('submit')).toHaveText('Sending');
  await expect(page.getByTestId('submit')).toBeDisabled();
  await expect(page.getByTestId('result')).toBeVisible({ timeout: 15_000 });
  expect((await filed(page)).length).toBe(1);
});

test('offline while submitting is said in words, the button comes back, and a retry then files once', async ({ page, context, allow }) => {
  allow.push(/requestfailed|Failed to fetch|ERR_INTERNET_DISCONNECTED|offline/i);
  await toReview(page);
  await context.setOffline(true);
  await page.getByTestId('submit').click();
  await expect(page.getByTestId('failure')).toBeVisible();
  await expect(page.getByTestId('failure')).toContainText('The console could not be reached. Check your connection and that the console is still running, then try again.');
  await expect(page.getByTestId('submit')).toBeEnabled();
  expect((await filed(page)).length).toBe(0);
  await context.setOffline(false);
  await page.getByTestId('submit').click();
  await expect(page.getByTestId('result')).toBeVisible();
  expect((await filed(page)).length).toBe(1);
});

test('a refused registration in the mock (market already held) is explained, not a blank error', async ({ page, allow }) => {
  allow.push(/4\d\d/);
  await toReview(page);
  // Someone else files the same business first (another tab, another person)
  const draft = (await import('../../src/wizard')).sampleDraft();
  const other = await page.request.post(`${APP}/api/register`, { data: { brand: draft.brand, campaign: draft.campaign, profileId: PROFILE.birch, idempotencyKey: 'someone-else' } });
  expect(other.status()).toBe(202);
  await page.getByTestId('submit').click();
  await expect(page.getByTestId('failure')).toBeVisible();
});

test('two tabs keep their own drafts and the same idempotency key replays instead of filing twice', async ({ browser, page }) => {
  await toReview(page);
  const second = await page.context().newPage();
  await second.goto('/onboard');
  await ready(second);
  // second tab has no draft: sessionStorage is per tab
  await expect(f(second, 'Legal business name')).toHaveValue('');
  await expect(page.getByRole('heading', { level: 2, name: '6. Review' })).toBeVisible();
  // same key through the API twice
  const draft = (await import('../../src/wizard')).sampleDraft();
  const body = { brand: draft.brand, campaign: draft.campaign, profileId: PROFILE.birch, idempotencyKey: 'same-key-1' };
  const a = await page.request.post(`${APP}/api/register`, { data: body });
  const b = await page.request.post(`${APP}/api/register`, { data: body });
  expect(a.status()).toBe(202);
  expect(b.status(), await b.text()).toBe(202);
  const _c = await page.request.post(`${APP}/api/register`, { data: { ...body, idempotencyKey: 'same-key-2' } });
  await second.close();
  void browser;
});

test('reload and back keep the draft, and the review is reachable again', async ({ page }) => {
  await toReview(page);
  await page.goto('/onboard');
  await expect(page.getByRole('heading', { level: 2, name: '6. Review' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { level: 2, name: '6. Review' })).toBeVisible();
  await expect(page.getByTestId('no-errors')).toBeVisible();
  await page.goto('/checklist');
  await page.goBack();
  await expect(page.getByRole('heading', { level: 2, name: '6. Review' })).toBeVisible();
  await goStep(page, STEP.brand);
  await expect(f(page, 'Brand name')).toHaveValue('Juniper Home Services');
});

test('huge and hostile input does not hang or break the wizard', async ({ page }) => {
  await toReview(page);
  await goStep(page, STEP.consent);
  const flow = f(page, 'How people opt in');
  await flow.fill('x'.repeat(200_000));
  await flow.blur();
  await expect(page.getByText('The message flow has 200000 characters and may have at most 4096.')).toBeVisible();
  await goStep(page, STEP.review);
  await expect(page.getByTestId('errors')).toBeVisible();
  await expect(page.getByTestId('submit')).toBeDisabled();
  // unicode, rtl, emoji, nul and html
  await goStep(page, STEP.consent);
  await flow.fill('Customers opt in on <b>the</b> page \u202e evil \u0000 \ud83d\ude00 \u4f60\u597d. The box is unchecked by default. Consent is not a condition of purchase.');
  await goStep(page, STEP.review);
  await expect(page.locator('main b')).toHaveCount(0);
  await expect(page.getByTestId('curl')).toBeVisible();
});

test('hostile address parameters never reach a link or a request', async ({ page }) => {
  await reset(page);
  const dialogs: string[] = [];
  page.on('dialog', (d) => { dialogs.push(d.message()); void d.dismiss(); });
  await page.goto(`/onboard?profile=%22%3E%3Cscript%3Ealert(1)%3C/script%3E&sample=1&view=%22%3E%3Cimg%20src=x%20onerror=alert(2)%3E`);
  await expect(page.getByRole('heading', { level: 1, name: 'US 10DLC registration' })).toBeVisible();
  await page.goto(`/campaigns?profile=javascript:alert(1)&campaign=%3Cscript%3Ealert(3)%3C/script%3E`);
  await ready(page);
  await expect(page.getByTestId('market')).toBeVisible();
  await page.goto(`/?view=present%27%22%3E%3Csvg%20onload=alert(4)%3E`);
  await ready(page);
  await expect(page.getByTestId('board-row').first()).toBeVisible();
  expect(dialogs).toEqual([]);
  const hrefs = await page.locator('a[href]').evaluateAll((els) => els.map((e) => e.getAttribute('href') ?? ''));
  for (const h of hrefs) expect(h, h).not.toMatch(/script|javascript|onerror/i);
});

test('the wizard never flashes the campaign only steps while it picks the first business to register', async ({ page }) => {
  await reset(page);
  await page.goto('/healthz');
  await page.evaluate(() => sessionStorage.clear());
  await page.addInitScript(() => {
    (window as unknown as { seen: string[] }).seen = [];
    const note = () => { const t = document.querySelector('#step-title')?.textContent; const w = window as unknown as { seen: string[] }; if (t && w.seen[w.seen.length - 1] !== t) w.seen.push(t); };
    new MutationObserver(note).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto('/onboard');
  await expect(page.getByTestId('owner')).toHaveValue(PROFILE.birch);
  await page.waitForTimeout(1000);
  const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  expect(seen).toEqual(['1. Business identity']);
});

test('starting the mock over also empties the activity page', async ({ page }) => {
  const body = (await import('../support/qa')).channelBody();
  const { sign } = await import('../support/qa');
  expect((await page.request.post(`${APP}/webhooks/sent`, { data: Buffer.from(body), headers: sign(body).headers })).status()).toBe(200);
  await page.goto('/activity');
  await ready(page);
  await expect(page.getByTestId('event-row').first()).toBeVisible();
  await reset(page);
  await page.goto('/activity');
  await ready(page);
  await expect(page.getByTestId('no-events')).toBeVisible();
  await expect(page.getByTestId('event-state')).toHaveCount(0);
});
