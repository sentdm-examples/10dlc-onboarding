import { campaignId } from '../support/api';
import { PROFILE } from '../support/env';
import { expect, test } from '../support/test';
import { goTo, openSample, STEP } from '../support/wizard';

// The smoke subset that Firefox, WebKit and WebKit with an iPhone profile run. The full suite runs on Chrome.

test('the board loads its rows', async ({ page, demo }) => {
  await demo.open('/');
  await expect(page.getByTestId('board-row')).toHaveCount(10);
  await expect(demo.row('Maple Street Dental').getByTestId('stage')).toHaveText('Live');
  await expect(demo.row('Harbor Bike Repair').getByTestId('stage')).toHaveText('Correction needed');
  await page.getByRole('button', { name: 'Needs you 3' }).click();
  await expect(page.getByTestId('board-row')).toHaveCount(3);
});

test('the wizard takes the sample to the review and files it', async ({ page, demo }) => {
  await demo.open('/onboard');
  await openSample(page);
  await goTo(page, STEP.review);
  await expect(page.getByTestId('no-errors')).toBeVisible();
  await page.getByTestId('submit').click();
  await expect(page.getByTestId('result').getByRole('heading', { level: 1 })).toHaveText('Birch Law Office: With The Campaign Registry or the carriers');
  await expect(page.getByTestId('result').getByTestId('stage')).toHaveText('In review');
});

test('the checklist loads and keeps a tick', async ({ page, demo }) => {
  await demo.open('/checklist');
  await expect(page.getByTestId('progress')).toHaveText('0 of 45 ready');
  await page.getByRole('checkbox', { name: /^The website is live and public/ }).check();
  await expect(page.getByTestId('progress')).toHaveText('1 of 45 ready');
});

test('the campaign editor opens for Harbor Bike Repair', async ({ page, demo }) => {
  const id = await campaignId(page, 'harbor');
  await demo.open(`/campaigns?profile=${PROFILE.harbor}&campaign=${id}`);
  await expect(page.getByTestId('reason')).toContainText('Sent says (CHANNEL_002):');
  await expect(page.getByTestId('editor')).toBeVisible();
  await page.getByLabel('How people opt in').fill('Customers opt in on harbor-bike-repair.example.com with an optional box that is unchecked by default. Consent is not a condition of purchase.');
  await expect(page.getByTestId('changes')).toHaveText('Only these fields are sent: message_flow.');
});

test('the activity page loads', async ({ page, demo }) => {
  await demo.open('/activity');
  await expect(page.getByRole('heading', { level: 1, name: 'Status changes Sent reported' })).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'The webhook' })).toBeVisible();
});
