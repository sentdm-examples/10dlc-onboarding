import { audit, auditBoth } from '../support/axe';
import { campaignId } from '../support/api';
import { PROFILE } from '../support/env';
import { expect, test } from '../support/test';
import { channelBody, sign } from '../support/webhook';
import { goTo, openReview, openSample, STEP } from '../support/wizard';

// axe with the WCAG 2.0, 2.1 and 2.2 A and AA rules and the best practice rules, at 1280 and at 390 pixels, on every page and on the states that change the page.
// Any violation fails. No rule is switched off.

test('the status board, with its details open and with a filter on', async ({ page, demo }) => {
  await demo.open('/');
  await expect(page.getByTestId('board-row')).toHaveCount(10);
  await auditBoth(page, 'the board');
  await demo.row('Harbor Bike Repair').getByText('What this means and what to do').click();
  await demo.row('Cedar Pet Care').getByText('What this means and what to do').click();
  await auditBoth(page, 'the board with details open');
  await page.getByRole('button', { name: 'Needs you 3' }).click();
  await auditBoth(page, 'the board filtered');
  await page.setViewportSize({ width: 1280, height: 800 });
  await demo.open('/?view=present');
  await auditBoth(page, 'the board in the presentation view');
});

test('the checklist for the US and for Great Britain', async ({ page, demo }) => {
  await demo.open('/checklist');
  await page.getByRole('checkbox', { name: /^The website is live and public/ }).check();
  await auditBoth(page, 'the US checklist');
  await page.getByRole('group', { name: 'Quick choices' }).getByRole('button', { name: 'GB' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'GB ALPHANUMERIC' })).toBeVisible();
  await auditBoth(page, 'the GB checklist');
  await page.getByLabel('Country code').fill('zz');
  await page.getByRole('button', { name: 'Show the checklist' }).click();
  await expect(page.getByText('The catalog lists no sender type for ZZ on SMS.')).toBeVisible();
  await auditBoth(page, 'the checklist of an unknown country');
});

test('the activity page with events, the sign in page and the page that does not exist', async ({ page, demo }) => {
  const account = crypto.randomUUID();
  const delivery = sign(channelBody({ accountId: account }));
  await page.request.post('/webhooks/sent', { headers: delivery.headers, data: delivery.data });
  await demo.open('/activity');
  await expect(page.getByTestId('event-row').filter({ hasText: account.slice(0, 8) })).toHaveCount(1);
  await expect(page.getByTestId('event-state').first()).toBeVisible();
  await auditBoth(page, 'the activity page');

  // The sign in page and the page that does not exist.
  await demo.open('/sign-in');
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
  await auditBoth(page, 'the sign in page');
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/this-page-does-not-exist');
  await expect(page.getByRole('heading', { level: 1, name: 'That page does not exist' })).toBeVisible();
  await auditBoth(page, 'the not found page');
});

// Each state is its own test, so a slow machine or a slow browser never has to finish a dozen scans inside one test.
test('the first step of the wizard with its errors', async ({ page, demo }) => {
  await demo.open('/onboard');
  await expect(page.getByTestId('owner')).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('The legal name is missing.')).toBeVisible();
  await auditBoth(page, 'the first step with its errors');
});

for (const step of [STEP.identity, STEP.brand, STEP.useCase, STEP.samples, STEP.consent]) {
  test(`the wizard step ${step}`, async ({ page, demo }) => {
    await demo.open('/onboard');
    await openSample(page);
    await goTo(page, step);
    await auditBoth(page, `the step ${step}`);
  });
}

test('the review with errors and warnings', async ({ page, demo }) => {
  await demo.open('/onboard');
  await openSample(page);
  await goTo(page, STEP.consent);
  await page.getByLabel('How people opt in').fill('People tell us they want texts when they call us on the phone.');
  await goTo(page, STEP.useCase);
  await page.getByTestId('use-cases').getByRole('checkbox', { name: /^CUSTOMER_CARE/ }).uncheck();
  await page.getByLabel('Messages per day').fill('2000');
  await openReview(page);
  await expect(page.getByTestId('errors')).toBeVisible();
  await expect(page.getByTestId('warnings')).toBeVisible();
  await auditBoth(page, 'the review with errors and warnings');
});

test('the review without findings', async ({ page, demo }) => {
  await demo.open('/onboard');
  await openSample(page);
  await openReview(page);
  await expect(page.getByTestId('no-errors')).toBeVisible();
  await auditBoth(page, 'the review without findings');
});

test('the page after filing', async ({ page, demo }) => {
  await demo.open('/onboard');
  await openSample(page);
  await openReview(page);
  await page.getByTestId('submit').click();
  await expect(page.getByTestId('result')).toBeVisible();
  await page.getByText('Review simulator for the mock of Sent').click();
  await auditBoth(page, 'the page after filing');
});

test('the editor of a campaign that came back', async ({ page, demo }) => {
  const id = await campaignId(page, 'harbor');
  await demo.open(`/campaigns?profile=${PROFILE.harbor}&campaign=${id}`);
  await expect(page.getByTestId('editor')).toBeVisible();
  await auditBoth(page, 'the editor of a campaign that came back');
});

test('the editor with a tier error', async ({ page, demo }) => {
  const id = await campaignId(page, 'harbor');
  await demo.open(`/campaigns?profile=${PROFILE.harbor}&campaign=${id}`);
  await page.getByLabel('Messages per day').fill('5000');
  await expect(page.getByTestId('plan-errors')).toBeVisible();
  await auditBoth(page, 'the editor with a tier error');
});

test('the editor after the correction', async ({ page, demo }) => {
  const id = await campaignId(page, 'harbor');
  await demo.open(`/campaigns?profile=${PROFILE.harbor}&campaign=${id}`);
  await page.getByLabel('How people opt in').fill('Customers opt in on harbor-bike-repair.example.com with an optional box that is unchecked by default. Consent is not a condition of purchase.');
  await expect(page.getByTestId('save')).toBeEnabled();
  await page.getByTestId('save').click();
  await expect(page.getByTestId('saved')).toBeVisible();
  await auditBoth(page, 'the editor after the correction');
});

test('the campaigns of a declined business', async ({ page, demo }) => {
  await demo.open(`/campaigns?profile=${PROFILE.cedar}`);
  await expect(page.getByRole('button', { name: 'Cannot be changed' })).toBeVisible();
  await auditBoth(page, 'the campaigns of a declined business');
});

test('the editor of a campaign in review', async ({ page, demo }) => {
  await demo.open(`/campaigns?profile=${PROFILE.juniper}`);
  await page.getByRole('button', { name: 'Edit this campaign' }).click();
  await auditBoth(page, 'the editor of a campaign in review');
});

test('a dark colour scheme passes as well', async ({ page, demo }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await demo.open('/');
  await expect(page.getByTestId('board-row')).toHaveCount(10);
  await audit(page, 'the board in the dark scheme');
  await demo.open('/onboard?sample=1');
  await expect(page.getByLabel('Legal business name')).toHaveValue('Juniper Home Services LLC');
  await audit(page, 'the wizard in the dark scheme');
  await openReview(page);
  await audit(page, 'the review in the dark scheme');
  await demo.open('/checklist');
  await audit(page, 'the checklist in the dark scheme');
});
