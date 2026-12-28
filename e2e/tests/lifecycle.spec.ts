import { expect, f, goStep, mockRequests, mockState, openPanel, PROFILE, ready, reset, STEP, test } from '../support/qa';

const owner = (page: import('@playwright/test').Page, name: string) => page.getByTestId('board-row').filter({ has: page.getByRole('heading', { name, exact: true }) });

async function fileFromSample(page: import('@playwright/test').Page, scenario: string) {
  await page.goto('/onboard?sample=1');
  await expect(f(page, 'Legal business name')).toHaveValue('Juniper Home Services LLC');
  await expect(page.getByTestId('owner')).toHaveValue(PROFILE.birch);
  await goStep(page, STEP.review);
  await expect(page.getByTestId('no-errors')).toBeVisible();
  await page.getByTestId('scenario').selectOption(scenario);
  await page.getByTestId('submit').click();
  await expect(page.getByTestId('result')).toBeVisible();
}
async function step(page: import('@playwright/test').Page) {
  const panel = await openPanel(page);
  await panel.getByLabel('Business').selectOption({ label: 'Birch Law Office' });
  await panel.getByRole('button', { name: 'Move the review one step' }).click();
  await expect(panel.getByRole('status')).not.toHaveText('');
  return (await panel.getByRole('status').textContent()) ?? '';
}
const birchState = async (page: import('@playwright/test').Page) => (await mockState(page)).owners.find((o) => o.profileId === PROFILE.birch);

test('lifecycle approved: first screen to live', async ({ page }) => {
  await reset(page);
  await page.goto('/');
  await ready(page);
  const board0 = owner(page, 'Birch Law Office');
  await expect(board0).toContainText('No US 10DLC market yet');
  await expect(board0.getByRole('link', { name: 'Start the registration' })).toBeVisible();
  await board0.getByRole('link', { name: 'Start the registration' }).click();
  await expect(page).toHaveURL(/\/onboard\?profile=e0000006/);
  await expect(page.getByTestId('owner')).toHaveValue(PROFILE.birch);
  await page.getByTestId('fill-sample').click();
  await expect(f(page, 'Legal business name')).toHaveValue('Juniper Home Services LLC');
  await goStep(page, STEP.review);
  await page.getByTestId('scenario').selectOption('approved');
  await page.getByTestId('submit').click();
  const result = page.getByTestId('result');
  await expect(result.getByRole('heading', { level: 1 })).toHaveText('Birch Law Office: With The Campaign Registry or the carriers');
  await expect(result).toContainText('Pending review');
  expect((await birchState(page))?.status).toBe('PENDING_REVIEW');
  // The request that reached the mock
  const reqs = await mockRequests(page);
  const post = reqs.filter((r) => r.method === 'POST' && r.path === '/v3/channels/sms').at(-1);
  expect(post?.profileId).toBe(PROFILE.birch);
  expect(post?.sandbox).toBe(false);
  // step 1: approved, number being acquired
  await step(page);
  expect((await birchState(page))?.status).toBe('PROVISIONING');
  await result.getByRole('link', { name: 'See the status board' }).click();
  await ready(page);
  await expect(owner(page, 'Birch Law Office')).toContainText('Approved, and a number is being acquired');
  await expect(owner(page, 'Birch Law Office')).toHaveAttribute('data-stage', 'acquiring_number');
  await expect(owner(page, 'Birch Law Office').getByTestId('campaign-status')).toHaveText('ACTIVE');
  // step 2: live
  await step(page);
  expect((await birchState(page))?.status).toBe('ACTIVE');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(owner(page, 'Birch Law Office')).toHaveAttribute('data-stage', 'live');
  await expect(owner(page, 'Birch Law Office')).toContainText('Nothing to do');
  await expect(owner(page, 'Birch Law Office')).toContainText('1 of 1 active');
  // webhooks reached the activity page: filed, approved, live
  await page.goto('/activity');
  await ready(page);
  const rows = page.getByTestId('event-row');
  await expect(rows.nth(0)).toContainText('Live');
  await expect(rows.nth(0)).toContainText('e0000006');
  await expect(rows.nth(0)).toContainText('ACTIVE');
  await expect(rows.nth(1)).toContainText('Approved');
  await expect(rows.nth(2)).toContainText('Filed');
  await expect(page.getByTestId('event-state').first()).toBeVisible();
});

test('lifecycle action needed then approved: wrong fix is sent back, right fix goes live', async ({ page }) => {
  await reset(page);
  await fileFromSample(page, 'action-needed');
  expect((await birchState(page))?.status).toBe('PENDING_REVIEW');
  await step(page);
  const st = await birchState(page);
  expect(st?.status).toBe('ACTION_NEEDED');
  expect(st?.reasonCode).toBe('CHANNEL_002');
  await page.goto('/');
  await ready(page);
  const row = owner(page, 'Birch Law Office');
  await expect(row).toHaveAttribute('data-stage', 'needs_correction');
  await expect(row).toContainText('The registration came back from review');
  await expect(row.getByTestId('campaign-status')).toHaveText('ACTION_NEEDED');
  await row.getByText('What this means and what to do').click();
  await expect(row.locator('.quote')).toContainText('CHANNEL_002');
  // Fix the campaign from the board link
  await row.getByRole('link', { name: 'Fix the campaign' }).click();
  await expect(page.getByTestId('editor')).toBeVisible();
  await expect(page.getByTestId('reason')).toContainText('CHANNEL_002');
  // nothing changed yet
  await expect(page.getByText('Nothing changed yet.')).toBeVisible();
  await expect(page.getByTestId('save')).toBeDisabled();
  // change description only (wrong fix): sent back again
  const desc = f(page, 'Campaign description');
  await desc.fill('Appointment reminders and service updates for Juniper Home Services customers who book a home visit, now with a clearer description.');
  await expect(page.getByTestId('changes')).toContainText('description');
  await expect(page.getByTestId('changes')).not.toContainText('message_flow');
  await expect(page.getByTestId('save')).toBeEnabled();
  await page.getByTestId('save').click();
  await expect(page.getByTestId('saved')).toContainText('Changed: description');
  expect((await birchState(page))?.status).toBe('PENDING_REVIEW');
  const patches = (await mockRequests(page)).filter((r) => r.method === 'PATCH');
  expect(patches).toHaveLength(1);
  expect(Object.keys(patches[0]?.body as object)).toEqual(['description']);
  // review: sent back again because the narrative did not change
  await step(page);
  expect((await birchState(page))?.status).toBe('ACTION_NEEDED');
  await page.goto(`/campaigns?profile=${PROFILE.birch}`);
  await ready(page);
  await page.getByRole('button', { name: 'Edit this campaign' }).click();
  await expect(page.getByTestId('editor')).toBeVisible();
  await f(page, 'How people opt in').fill('Customers opt in when they book a visit on juniper-home.example.com by ticking an optional box that is unchecked by default. Consent is not a condition of purchase, and we added a second sentence about frequency.');
  await expect(page.getByTestId('changes')).toContainText('message_flow');
  await page.getByTestId('save').click();
  await expect(page.getByTestId('saved')).toContainText('message_flow');
  expect((await birchState(page))?.status).toBe('PENDING_REVIEW');
  await step(page);
  expect((await birchState(page))?.status).toBe('PROVISIONING');
  await step(page);
  expect((await birchState(page))?.status).toBe('ACTIVE');
  await page.goto('/');
  await ready(page);
  await expect(owner(page, 'Birch Law Office')).toHaveAttribute('data-stage', 'live');
  await page.goto('/activity');
  await ready(page);
  const labels = await page.getByTestId('event-row').allInnerTexts();
  const joined = labels.join('\n');
  for (const l of ['Changes requested', 'Filed', 'Approved', 'Live']) expect(joined).toContain(l);
  const mockEvents = (await mockRequests(page)).length;
  expect(mockEvents).toBeGreaterThan(2);
});

test('lifecycle declined: ends on the declined stage with the right words and no fix path', async ({ page }) => {
  await reset(page);
  await fileFromSample(page, 'declined');
  await step(page);
  const st = await birchState(page);
  expect(st?.status).toBe('ACTION_NEEDED');
  expect(st?.reasonCode).toBe('CHANNEL_003');
  expect(st?.campaigns[0]?.status).toBe('DECLINED');
  await step(page);
  await page.goto('/');
  await ready(page);
  const row = owner(page, 'Birch Law Office');
  await expect(row).toHaveAttribute('data-stage', 'rejected');
  await expect(row).toContainText('The registration was rejected');
  await expect(row.getByTestId('campaign-status')).toHaveText('DECLINED');
  await expect(row.getByRole('link', { name: 'Fix the campaign' })).toHaveCount(0);
  await row.getByRole('link', { name: 'Open the campaigns' }).click();
  await expect(page.getByRole('button', { name: 'Cannot be changed' })).toBeDisabled();
  await expect(page.getByText('The carriers declined it. Contact support to have it refiled after the correction.')).toBeVisible();
  await page.goto('/activity');
  await ready(page);
  await expect(page.getByTestId('event-row').first()).toContainText('Rejected');
  await expect(page.getByTestId('event-row').first()).toContainText('CHANNEL_003');
});
