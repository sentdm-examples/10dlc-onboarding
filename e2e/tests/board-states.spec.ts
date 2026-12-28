import { expect, mockState, MOCK, noHScroll, openPanel, ready, reset, test } from '../support/qa';

const row = (page: import('@playwright/test').Page, name: string, place?: string) => page.getByTestId('board-row').filter({ has: page.getByRole('heading', { name, exact: true }) }).filter(place ? { hasText: place } : {});

test('the board shows a row for every market, with the stage the mock holds', async ({ page }) => {
  await reset(page);
  await page.goto('/');
  await ready(page);
  await expect(page.getByTestId('board-row')).toHaveCount(10);
  const expected: Record<string, { stage: string; headline: string; who: string; campaign?: string; vetting?: string; pills: string[] }> = {
    'Birch Law Office': { stage: 'not_started', headline: 'No US 10DLC market yet', who: 'Waiting on you', pills: ['Not started'] },
    'Cedar Pet Care': { stage: 'rejected', headline: 'The registration was rejected', who: 'Waiting on you', campaign: 'DECLINED', vetting: 'Vetting pending (PENDING)', pills: ['Action needed', 'Rejected'] },
    'Harbor Bike Repair': { stage: 'needs_correction', headline: 'The registration came back from review', who: 'Waiting on you', campaign: 'ACTION_NEEDED', vetting: 'Vetting pending (PENDING)', pills: ['Action needed', 'Correction needed'] },
    'Juniper Home Services': { stage: 'in_review', headline: 'With The Campaign Registry or the carriers', who: 'With the registry and carriers', campaign: 'PENDING_REVIEW', vetting: 'No record', pills: ['Pending review', 'In review'] },
    'Alder Yoga Studio': { stage: 'lapsed', headline: 'The market has no sender', who: 'Waiting on Sent', campaign: 'INACTIVE', vetting: 'Vetting score 78 (ACTIVE)', pills: ['Inactive', 'No sender'] },
    'Fern Garden Supply': { stage: 'setting_up', headline: 'Sent is setting the market up', who: 'Waiting on Sent', vetting: 'Not registered yet', pills: ['Provisioning', 'Sent is setting it up'] },
    'Lantern Books': { stage: 'live', headline: 'Live', who: 'Nothing to do', campaign: 'ACTIVE', vetting: 'Vetting score 82 (ACTIVE)', pills: ['Active', 'Live'] },
    'Maple Street Dental': { stage: 'live', headline: 'Live', who: 'Nothing to do', campaign: 'ACTIVE', vetting: 'Vetting score 78 (ACTIVE)', pills: ['Active', 'Live'] },
  };
  for (const [name, e] of Object.entries(expected)) {
    const r = row(page, name);
    await expect(r, name).toHaveAttribute('data-stage', e.stage);
    await expect(r.locator('.headline'), name).toHaveText(e.headline);
    await expect(r.locator('.who'), name).toHaveText(e.who);
    for (const pill of e.pills) await expect(r.locator('.pills'), `${name} ${pill}`).toContainText(pill);
    if (e.campaign) await expect(r.getByTestId('campaign-status').first(), name).toHaveText(e.campaign);
    if (e.vetting) await expect(r.getByTestId('vetting'), name).toHaveText(e.vetting);
  }
  await expect(row(page, 'Your organization', 'GB ALPHANUMERIC')).toHaveAttribute('data-stage', 'live');
  await expect(row(page, 'Your organization', 'US 10DLC')).toHaveAttribute('data-stage', 'live');
  await expect(row(page, 'Lantern Books').getByTestId('campaign-status')).toHaveText('ACTIVE');
  await expect(row(page, 'Lantern Books')).toContainText('the organization’s');
  // the mock agrees
  const st = await mockState(page);
  for (const o of st.owners) {
    if (o.profileId === null) continue;
    const name = o.name;
    const r = row(page, name);
    if (o.status === null) await expect(r).toHaveAttribute('data-stage', 'not_started');
    else await expect(r.locator('.pills')).toContainText(o.status === 'ACTION_NEEDED' ? 'Action needed' : o.status === 'PENDING_REVIEW' ? 'Pending review' : o.status === 'ACTIVE' ? 'Active' : o.status === 'INACTIVE' ? 'Inactive' : 'Provisioning');
  }
  // order: what waits on you first
  const owners = await page.getByTestId('board-row').evaluateAll((els) => els.map((e) => e.getAttribute('data-owner')));
  expect(owners.slice(0, 3).sort()).toEqual(['Birch Law Office', 'Cedar Pet Care', 'Harbor Bike Repair']);
  // what each means, open and read
  const harbor = row(page, 'Harbor Bike Repair');
  await harbor.getByText('What this means and what to do').click();
  await expect(harbor.locator('details')).toContainText('A reviewer sent the registration back for correction.');
  await expect(harbor.locator('.quote')).toContainText('Sent says (CHANNEL_002)');
  await expect(harbor.getByRole('link', { name: 'Sources' }).or(harbor.getByRole('link', { name: 'Sent docs' }))).toHaveAttribute('href', /^https:\/\/docs\.sent\.dm\//);
});

test('filters count and narrow the rows, and say so when a group is empty', async ({ page, browserName }) => {
  await reset(page);
  await page.goto('/');
  await ready(page);
  const chip = (n: string) => page.getByRole('group', { name: 'Filter by who is waiting' }).getByRole('button', { name: new RegExp(`^${n}\\s`) });
  const counts = { All: 10, 'Needs you': 3, 'In review': 1, 'Sent is working': 2, Live: 4 };
  for (const [n, c] of Object.entries(counts)) await expect(chip(n)).toContainText(String(c));
  await expect(chip('All')).toHaveAttribute('aria-pressed', 'true');
  for (const [n, c] of Object.entries(counts)) {
    await chip(n).click();
    await expect(chip(n)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('board-row')).toHaveCount(c);
  }
  await chip('Needs you').click();
  expect((await page.getByTestId('board-row').evaluateAll((e) => e.map((x) => x.getAttribute('data-owner')))).sort()).toEqual(['Birch Law Office', 'Cedar Pet Care', 'Harbor Bike Repair']);
  await chip('Sent is working').click();
  expect((await page.getByTestId('board-row').evaluateAll((e) => e.map((x) => x.getAttribute('data-owner')))).sort()).toEqual(['Alder Yoga Studio', 'Fern Garden Supply']);
  // empty group: move Juniper to live from the panel
  await chip('In review').click();
  const panel = await openPanel(page);
  await panel.getByLabel('Business').selectOption({ label: 'Juniper Home Services' });
  await panel.getByRole('button', { name: 'Move the review one step' }).click();
  await expect(panel.getByRole('status')).toContainText('approved');
  await panel.getByRole('button', { name: 'Move the review one step' }).click();
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(chip('In review')).toContainText('0');
  await expect(page.getByText('Nothing in this group.')).toBeVisible();
  await expect(page.getByTestId('board-row')).toHaveCount(0);
  await expect(chip('Live')).toContainText('5');
  // keyboard: chips are real buttons in tab order and Space or Enter toggles them
  test.skip(browserName === 'webkit' && process.platform === 'darwin', 'Safari on macOS does not tab to buttons by default');
  await chip('All').focus();
  await page.keyboard.press('Tab');
  await expect(chip('Needs you')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(chip('Needs you')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Space');
  await expect(chip('In review')).toHaveAttribute('aria-pressed', 'true');
  await noHScroll(page);
});

test('the board keeps its last answer when a read fails, and recovers', async ({ page, allow }) => {
  allow.push(/502/);
  await reset(page);
  await page.goto('/');
  await ready(page);
  await expect(page.getByTestId('board-row')).toHaveCount(10);
  await page.route('**/api/board', (route) => route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ error: 'Sent answered 502.' }) }));
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.locator('p.notice.bad[role=alert]')).toContainText('Sent answered 502.');
  await expect(page.getByTestId('board-row')).toHaveCount(10);
  await page.unroute('**/api/board');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.locator('p.notice.bad[role=alert]')).toHaveCount(0);
});

test('the board loads with offline then recovers; slow network shows loading text', async ({ page, context, allow }) => {
  allow.push(/requestfailed|ERR_INTERNET_DISCONNECTED|Failed to fetch|offline/i);
  await reset(page);
  await page.route('**/api/board', async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
  await page.goto('/');
  await expect(page.getByText('Reading the markets.')).toBeVisible();
  await expect(page.getByTestId('board-row')).toHaveCount(10);
  await page.unroute('**/api/board');
  await context.setOffline(true);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.locator('p.notice.bad[role=alert]')).toBeVisible();
  await expect(page.getByTestId('board-row')).toHaveCount(10);
  await context.setOffline(false);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.locator('p.notice.bad[role=alert]')).toHaveCount(0);
});

test('more profiles than the board reads is said out loud', async ({ page }) => {
  await reset(page);
  // the mock is offline test fiction, so profiles are made on it directly
  for (let i = 0; i < 45; i++) {
    const r = await page.request.post(`${MOCK}/v3/sender-profiles`, { headers: { 'x-api-key': 'mock_key_for_offline_demo_only', 'content-type': 'application/json', 'idempotency-key': `qa-${i}-${Date.now()}` }, data: { name: `QA Profile ${i}`, short_name: `QA${i}` } });
    expect(r.status()).toBeLessThan(300);
  }
  await page.goto('/');
  await ready(page);
  await expect(page.getByRole('status').filter({ hasText: 'Showing the first' })).toContainText('Showing the first 50 of 53 sender profiles. Raise BOARD_MAX_PROFILES to read more.');
  await reset(page);
});
