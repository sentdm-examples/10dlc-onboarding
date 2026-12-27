import { MOCK_KEY, PROFILE } from '../support/env';
import { expect, test } from '../support/test';

// The status board: one row for each market, with its status, its stage, who is waiting and what Sent said.

const ROWS: [owner: string, status: string, stage: string][] = [
  ['Birch Law Office', '', 'Not started'],
  ['Cedar Pet Care', 'Action needed', 'Rejected'],
  ['Harbor Bike Repair', 'Action needed', 'Correction needed'],
  ['Juniper Home Services', 'Pending review', 'In review'],
  ['Alder Yoga Studio', 'Inactive', 'No sender'],
  ['Fern Garden Supply', 'Provisioning', 'Sent is setting it up'],
  ['Lantern Books', 'Active', 'Live'],
  ['Maple Street Dental', 'Active', 'Live'],
];

test('the board lists every business with its status and its stage', async ({ page, demo }) => {
  await demo.open('/');
  await expect(page.getByTestId('board-row')).toHaveCount(10);
  for (const [owner, status, stage] of ROWS) {
    const row = demo.row(owner);
    await expect(row.getByTestId('stage')).toHaveText(stage);
    if (status) await expect(row.getByTestId('status')).toHaveText(status);
    else await expect(row.getByTestId('status')).toHaveCount(0);
  }
  // The organization holds a live US 10DLC market and a live sender id in Great Britain, one row each.
  const org = page.getByTestId('board-row').filter({ has: page.getByRole('heading', { name: 'Your organization' }) });
  await expect(org).toHaveCount(2);
  await expect(org.filter({ hasText: 'GB ALPHANUMERIC' }).getByTestId('stage')).toHaveText('Live');
  await expect(org.filter({ hasText: 'US 10DLC' }).getByTestId('stage')).toHaveText('Live');
});

test('the filters group the rows by who is waiting, and the counts add up', async ({ page, demo }) => {
  await demo.open('/');
  const chips = page.getByRole('group', { name: 'Filter by who is waiting' });
  await expect(chips.getByRole('button', { name: 'All 10' })).toHaveAttribute('aria-pressed', 'true');
  const groups: [chip: string, owners: string[]][] = [
    ['Needs you 3', ['Birch Law Office', 'Cedar Pet Care', 'Harbor Bike Repair']],
    ['In review 1', ['Juniper Home Services']],
    ['Sent is working 2', ['Alder Yoga Studio', 'Fern Garden Supply']],
    ['Live 4', ['Lantern Books', 'Maple Street Dental', 'Your organization', 'Your organization']],
  ];
  for (const [chip, owners] of groups) {
    await chips.getByRole('button', { name: chip }).click();
    await expect(chips.getByRole('button', { name: chip })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('board-row')).toHaveCount(owners.length);
    expect(await page.getByTestId('board-row').getByRole('heading', { level: 3 }).allTextContents()).toEqual(expect.arrayContaining(owners));
  }
  await chips.getByRole('button', { name: 'All 10' }).click();
  await expect(page.getByTestId('board-row')).toHaveCount(10);
});

test('the details of a row quote the reason of Sent word for word, and each row says how the brand was vetted', async ({ page, demo }) => {
  // The words of the reviewer, as the mock answers them.
  const read = await page.request.get(`${demo.mock}/v3/channels/sms/US/TEN_DLC`, { headers: { 'x-api-key': MOCK_KEY, 'x-profile-id': PROFILE.harbor } });
  const reason = ((await read.json()) as { data: { reason: string } }).data.reason;
  expect(reason).toContain('The reviewer asked for the consent narrative');

  await demo.open('/');
  const harbor = demo.row('Harbor Bike Repair');
  await harbor.getByText('What this means and what to do').click();
  await expect(harbor.getByText('A reviewer sent the registration back for correction.')).toBeVisible();
  const quote = harbor.locator('.quote');
  await expect(quote).toContainText('Sent says (CHANNEL_002):');
  await expect(quote).toContainText(reason);
  // A row that nothing is wrong with has no quote.
  const maple = demo.row('Maple Street Dental');
  await maple.getByText('What this means and what to do').click();
  await expect(maple.locator('.quote')).toHaveCount(0);

  const cedar = demo.row('Cedar Pet Care');
  await cedar.getByText('What this means and what to do').click();
  await expect(cedar.locator('.quote')).toContainText('Sent says (CHANNEL_003):');
  await expect(cedar.locator('.quote')).toContainText('was declined by the carriers. Sent emailed the details. Contact support to have it refiled.');

  // Each row says how the brand was vetted, in words.
  await demo.open('/');
  const cases: [string, string][] = [
    ['Maple Street Dental', 'Vetting score 78 (ACTIVE)'],
    ['Cedar Pet Care', 'Vetting pending (PENDING)'],
    ['Juniper Home Services', 'No record'],
    ['Fern Garden Supply', 'Not registered yet'],
    ['Lantern Books', 'Vetting score 82 (ACTIVE)'],
  ];
  for (const [owner, text] of cases) await expect(demo.row(owner).getByTestId('vetting')).toHaveText(text);
  await expect(demo.row('Lantern Books')).toContainText('Northwind Messaging (the organization\u2019s)');
});

test('Refresh reads the markets again and shows a review that moved', async ({ page, demo }) => {
  await demo.open('/');
  await expect(demo.row('Juniper Home Services').getByTestId('stage')).toHaveText('In review');
  const stamp = await page.getByTestId('updated').textContent();
  expect(stamp).toMatch(/^Updated .*refreshes every 15 seconds\.$/);
  await demo.advance(PROFILE.juniper);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(demo.row('Juniper Home Services').getByTestId('stage')).toHaveText('Getting a number');
  await expect(demo.row('Juniper Home Services').getByTestId('campaign-status')).toHaveText('ACTIVE');
});

test('the buttons of a row lead to the next step for that business', async ({ page, demo }) => {
  await demo.open('/');
  await demo.row('Birch Law Office').getByRole('link', { name: 'Start the registration' }).click();
  await expect(page).toHaveURL(new RegExp(`/onboard\\?profile=${PROFILE.birch}$`));
  await expect(page.getByRole('heading', { level: 1, name: 'US 10DLC registration' })).toBeVisible();

  await demo.open('/');
  await demo.row('Harbor Bike Repair').getByRole('link', { name: 'Fix the campaign' }).click();
  await expect(page).toHaveURL(new RegExp(`/campaigns\\?profile=${PROFILE.harbor}&campaign=`));
  await expect(page.getByTestId('editor')).toBeVisible();

  await demo.open('/');
  await expect(demo.row('Maple Street Dental').getByRole('link', { name: 'Open the campaigns' })).toBeVisible();
  await expect(demo.row('Maple Street Dental').getByRole('link', { name: 'Start the registration' })).toHaveCount(0);
});
