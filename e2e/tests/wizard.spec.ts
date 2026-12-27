import { MOCK_KEY, PROFILE } from '../support/env';
import { expect, test } from '../support/test';
import { field, goTo, openReview, openSample, STEP, stepper } from '../support/wizard';

// The registration wizard: six steps, checked against the compliance catalog as the person types.

test('each field is checked as the person types: an empty first step names every missing field, and a wrong value is named when the person leaves it', async ({ page, demo }) => {
  await demo.open('/onboard');
  await expect(page.getByRole('heading', { level: 2, name: '1. Business identity' })).toBeVisible();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('The legal name is missing.')).toBeVisible();
  await expect(page.getByText('The entity type is missing.')).toBeVisible();
  await expect(page.getByText('The tax id is missing.')).toBeVisible();
  await expect(page.getByText('The street is missing.')).toBeVisible();
  await expect(page.getByText('Fill in the legal name.')).toBeVisible();
  await expect(page.getByLabel('Legal business name')).toBeFocused();
  await expect(page.getByLabel('Legal business name')).toHaveAttribute('aria-invalid', 'true');
  // Still on step 1: the wizard does not move on with errors.
  await expect(page.getByRole('heading', { level: 2, name: '1. Business identity' })).toBeVisible();
  // Filling the field takes its message away.
  await page.getByLabel('Legal business name').fill('Birch Law Office PLLC');
  await expect(page.getByText('The legal name is missing.')).toHaveCount(0);

  // A wrong value is named once the person leaves its field.
  await demo.open('/onboard');
  await openSample(page);
  await goTo(page, STEP.brand);
  const email = page.getByLabel('Contact email');
  await email.fill('dana-at-example');
  await email.blur();
  await expect(page.getByText('The contact email is not in the format Sent accepts.')).toBeVisible();
  await expect(page.getByText('Use an address like name@example.com.')).toBeVisible();
  const phone = page.getByLabel('Contact phone');
  await phone.fill('212 555 0142');
  await phone.blur();
  await expect(page.getByText('The contact phone is not in the format Sent accepts.')).toBeVisible();
  await expect(page.getByText(/Use E\.164: a plus sign, the country code and the number/)).toBeVisible();
  const site = page.getByLabel('Website');
  await site.fill('juniper-home');
  await site.blur();
  await expect(page.getByText('The website is not in the format Sent accepts.')).toBeVisible();
  await expect(page.getByLabel('Contact email')).toHaveAttribute('aria-invalid', 'true');
  await email.fill('dana@juniper-home.example.com');
  await expect(page.getByText('The contact email is not in the format Sent accepts.')).toHaveCount(0);
  await expect(email).not.toHaveAttribute('aria-invalid', 'true');
  // A brand with a bad field cannot leave its step.
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: '2. Brand' })).toBeVisible();
  await expect(site).toBeFocused();
});

test('the sample business reaches the review clean, and a weak consent narrative is only a warning', async ({ page, demo }) => {
  await demo.open('/onboard');
  await openSample(page);
  await expect(page.getByTestId('fill-sample')).toBeVisible();
  await openReview(page);
  await expect(page.getByTestId('no-errors')).toHaveText('Nothing. Every field passes the rules of the compliance catalog.');
  await expect(page.getByTestId('no-warnings')).toBeVisible();
  await expect(page.getByTestId('errors')).toHaveCount(0);
  await expect(page.getByTestId('warnings')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'What reviewers look for' })).toBeVisible();
  // The summary masks the tax id and shows the campaign.
  await expect(page.getByTestId('review').getByText('\u2022\u2022\u2022\u2022\u2022\u20226789')).toBeVisible();
  await expect(page.getByTestId('review').getByText('ACCOUNT_NOTIFICATION (1), CUSTOMER_CARE (1)')).toBeVisible();
  await expect(page.getByTestId('submit')).toBeEnabled();

  // A weak consent narrative is listed as a warning and does not block the request.
  await demo.open('/onboard');
  await openSample(page);
  await goTo(page, STEP.consent);
  await page.getByLabel('How people opt in').fill('People tell us they want texts when they call us on the phone.');
  await openReview(page);
  const warnings = page.getByTestId('warnings');
  await expect(warnings).toContainText('The consent narrative is short, and carriers reject vague descriptions.');
  await expect(warnings).toContainText('The consent narrative does not say that consent is not a condition of purchase.');
  await expect(page.getByTestId('no-errors')).toBeVisible();
  await expect(page.getByTestId('submit')).toBeEnabled();
  // The link next to a warning goes to the step that holds the field.
  await warnings.getByRole('button', { name: 'Go to the step' }).first().click();
  await expect(page.getByRole('heading', { level: 2, name: '5. Consent and replies' })).toBeFocused();
});

test('a campaign has at most five use cases, and the tier follows the volume', async ({ page, demo }) => {
  await demo.open('/onboard');
  await openSample(page);
  await goTo(page, STEP.useCase);
  const boxes = page.getByTestId('use-cases').getByRole('checkbox');
  await expect(boxes).toHaveCount(11);
  await expect(page.getByTestId('use-cases').getByText('required, 1 to 5')).toBeVisible();
  await expect(page.locator('[data-testid="use-cases"] input:checked')).toHaveCount(2);
  for (const name of ['MARKETING', 'FRAUD_ALERT', '2FA']) await page.getByTestId('use-cases').getByRole('checkbox', { name: new RegExp(`^${name}`) }).check();
  await expect(page.locator('[data-testid="use-cases"] input:checked')).toHaveCount(5);
  await expect(page.locator('[data-testid="use-cases"] input:not(:checked)')).toHaveCount(6);
  for (const box of await page.locator('[data-testid="use-cases"] input:not(:checked)').all()) await expect(box).toBeDisabled();
  // Taking one away frees the others again.
  await page.getByTestId('use-cases').getByRole('checkbox', { name: /^2FA/ }).uncheck();
  await expect(page.locator('[data-testid="use-cases"] input:not(:checked):not(:disabled)')).toHaveCount(7);
  // Five use cases need a sample each, and five samples is the limit across the campaign.
  await goTo(page, STEP.samples);
  await expect(page.getByTestId('sample-count')).toHaveText('4 of 5 sample messages used.');

  // The tier follows the volume: 1999 is low and 2000 is standard.
  await demo.open('/onboard');
  await openSample(page);
  await goTo(page, STEP.useCase);
  const volume = page.getByLabel('Messages per day');
  await volume.fill('1999');
  await expect(page.getByTestId('tier')).toHaveText('Low volume: below 2,000 messages a day.');
  await volume.fill('2000');
  await expect(page.getByTestId('tier')).toHaveText('Standard volume: 2,000 or more messages a day.');
  await volume.fill('lots');
  await expect(page.getByTestId('tier')).toHaveText('The tier follows from this number.');
  await volume.blur();
  await expect(page.getByText('The volume is not a positive whole number.')).toBeVisible();
});

test('a standard campaign with one use case needs two sample messages', async ({ page, demo }) => {
  await demo.open('/onboard');
  await openSample(page);
  await goTo(page, STEP.useCase);
  await page.getByTestId('use-cases').getByRole('checkbox', { name: /^CUSTOMER_CARE/ }).uncheck();
  await page.getByLabel('Messages per day').fill('2000');
  await goTo(page, STEP.samples);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const rule = 'A standard campaign with one use case needs at least two sample messages.';
  await expect(page.getByText(rule)).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: '4. Sample messages' })).toBeVisible();
  // The review repeats it and keeps the button off.
  await openReview(page);
  await expect(page.getByTestId('errors')).toContainText(rule);
  await expect(page.getByTestId('submit')).toBeDisabled();
  await expect(page.getByText('Fix the errors above first. Sent would refuse this request.')).toBeVisible();
  // A second sample clears it.
  await page.getByTestId('errors').getByRole('button', { name: 'Go to the step' }).click();
  await page.getByRole('button', { name: 'Add a sample for ACCOUNT_NOTIFICATION' }).click();
  await page.getByLabel('Sample message 2').fill('Juniper Home Services: your technician is on the way. Reply STOP to opt out.');
  await expect(page.getByTestId('sample-count')).toHaveText('2 of 5 sample messages used.');
  await expect(page.getByText(rule)).toHaveCount(0);
  await openReview(page);
  await expect(page.getByTestId('submit')).toBeEnabled();
});

test('the request preview says sandbox and never holds the key', async ({ page, demo }) => {
  await demo.open('/onboard');
  await openSample(page);
  await openReview(page);
  const curl = page.getByTestId('curl');
  await expect(curl).toContainText('curl -X POST');
  await expect(curl).toContainText('/v3/channels/sms');
  await expect(curl).toContainText('"sandbox": true');
  await expect(curl).toContainText('x-api-key: $SENT_DM_API_KEY');
  await expect(curl).toContainText(`x-profile-id: ${PROFILE.birch}`);
  await expect(curl).toContainText('Idempotency-Key: register-');
  expect(await curl.textContent()).not.toContain(MOCK_KEY);
  expect(await page.content()).not.toContain(MOCK_KEY);
  expect(await page.evaluate(() => JSON.stringify({ ...window.sessionStorage }))).not.toContain('mock_key');
});

test('a registration that is approved goes live and the board shows it', async ({ page, demo }) => {
  await demo.open('/onboard');
  await openSample(page);
  await openReview(page);
  await expect(page.getByTestId('scenario')).toHaveValue('approved');
  await page.getByTestId('submit').click();
  const result = page.getByTestId('result');
  await expect(result.getByRole('heading', { level: 1 })).toHaveText('Birch Law Office: With The Campaign Registry or the carriers');
  await expect(result.getByTestId('stage')).toHaveText('In review');
  await expect(result.getByTestId('status')).toHaveText('Pending review');
  await expect(result.getByRole('heading', { level: 1 })).toBeFocused();

  await result.getByText('Review simulator for the mock of Sent').click();
  await result.getByRole('button', { name: 'Move the review one step' }).click();
  await expect(result.getByRole('status').filter({ hasText: 'The carriers approved the campaign.' })).toBeVisible();
  await result.getByRole('button', { name: 'Move the review one step' }).click();
  await expect(result.getByRole('status').filter({ hasText: 'A number is assigned and the market can send.' })).toBeVisible();

  await result.getByRole('link', { name: 'See the status board' }).click();
  const birch = demo.row('Birch Law Office');
  await expect(birch.getByTestId('stage')).toHaveText('Live');
  await expect(birch.getByTestId('campaign-status')).toHaveText('ACTIVE');
  await expect(birch).toContainText('1 of 1 active');
  await expect(birch.getByTestId('vetting')).toHaveText('Vetting score 78 (ACTIVE)');
});

test('a registration that is sent back is corrected in the campaign editor and then goes live', async ({ page, demo }) => {
  await demo.open('/onboard');
  await openSample(page);
  await openReview(page);
  await page.getByTestId('scenario').selectOption('action-needed');
  await page.getByTestId('submit').click();
  const result = page.getByTestId('result');
  await expect(result.getByTestId('stage')).toHaveText('In review');
  await result.getByText('Review simulator for the mock of Sent').click();
  await result.getByRole('button', { name: 'Move the review one step' }).click();
  await expect(result.getByRole('status').filter({ hasText: 'A reviewer sent the campaign back for correction.' })).toBeVisible();

  await result.getByRole('link', { name: 'See the status board' }).click();
  const birch = demo.row('Birch Law Office');
  await expect(birch.getByTestId('stage')).toHaveText('Correction needed');
  await birch.getByRole('link', { name: 'Fix the campaign' }).click();
  await expect(page.getByTestId('reason')).toContainText('The reviewer asked for the consent narrative to name the page where people opt in');
  const flow = page.getByLabel('How people opt in');
  await flow.fill(`${await flow.inputValue()} The opt in box is on the booking page at birch-law.example.com and it starts unchecked.`);
  await expect(page.getByTestId('changes')).toHaveText('Only these fields are sent: message_flow.');
  await page.getByTestId('save').click();
  await expect(page.getByTestId('saved')).toContainText('Changed: message_flow. The market is now in review');

  await demo.advance(PROFILE.birch, 2);
  await page.goto('/');
  await expect(demo.row('Birch Law Office').getByTestId('stage')).toHaveText('Live');
});

test('a declined registration is shown as rejected and its campaign cannot be changed', async ({ page, demo }) => {
  await demo.open('/onboard');
  await openSample(page);
  await openReview(page);
  await page.getByTestId('scenario').selectOption('declined');
  await page.getByTestId('submit').click();
  const result = page.getByTestId('result');
  await expect(result.getByTestId('stage')).toHaveText('In review');
  await result.getByText('Review simulator for the mock of Sent').click();
  await result.getByRole('button', { name: 'Move the review one step' }).click();
  await expect(result.getByRole('status').filter({ hasText: 'The carriers declined the campaign.' })).toBeVisible();

  await page.goto('/');
  const birch = demo.row('Birch Law Office');
  await expect(birch.getByTestId('stage')).toHaveText('Rejected');
  await expect(birch.getByTestId('campaign-status')).toHaveText('DECLINED');
  await birch.getByRole('link', { name: 'Open the campaigns' }).click();
  await expect(page.getByRole('button', { name: 'Cannot be changed' })).toBeDisabled();
  await expect(page.getByTestId('editor')).toHaveCount(0);
});

test('a business that already holds a brand only adds a campaign', async ({ page, demo }) => {
  await demo.open(`/onboard?profile=${PROFILE.maple}`);
  await expect(page.getByText('This business already holds a registered brand, so you are adding a campaign.')).toBeVisible();
  await expect(page.getByTestId('owner-state')).toContainText('Maple Street Dental holds the US 10DLC market: live.');
  await expect(page.getByTestId('owner-state')).toContainText('The brand Maple Street Dental is already filed, so only the campaign steps follow.');
  await expect(stepper(page).getByRole('button')).toHaveText(['1Campaign use case', '2Sample messages', '3Consent and replies', '4Review']);
  await page.getByTestId('fill-sample').click();
  await openReview(page);
  await expect(page.getByRole('heading', { name: 'Brand (already filed)' })).toBeVisible();
  await expect(page.getByTestId('review').getByText('Maple Street Dental', { exact: true })).toBeVisible();
  await expect(page.getByTestId('curl')).toContainText('/v3/channels/sms/US/TEN_DLC/campaigns');
  await page.getByTestId('submit').click();
  await expect(page.getByTestId('result').getByRole('heading', { level: 1 })).toHaveText('Maple Street Dental: With The Campaign Registry or the carriers');

  // The mock got a campaign for the market, not a second market.
  const posts = (await demo.mockRequests()).filter((entry) => entry.method === 'POST');
  expect(posts.map((entry) => entry.path)).toEqual(['/v3/channels/sms/US/TEN_DLC/campaigns']);
  expect(posts[0]?.profileId).toBe(PROFILE.maple);
  await page.goto('/');
  await expect(demo.row('Maple Street Dental').getByTestId('campaign-status')).toHaveText(['ACTIVE', 'PENDING_REVIEW']);
});

test('a refusal of Sent is shown in plain words under the button', async ({ page, demo }) => {
  // Fern Garden Supply has a brand that is still being set up, so Sent has no registration to attach a campaign to.
  await demo.open(`/onboard?profile=${PROFILE.fern}`);
  await page.getByTestId('fill-sample').click();
  await openReview(page);
  await page.getByTestId('submit').click();
  const failure = page.getByTestId('failure');
  await expect(failure).toContainText('Sent refused the request body');
  await expect(failure).toContainText('brand: The market\u2019s identity has no registration yet.');
  await expect(page.getByTestId('result')).toHaveCount(0);
  await expect(page.getByTestId('submit')).toBeEnabled();
});

test('?sample=1 fills the wizard with a fictional business, and a half written registration survives a reload of the tab', async ({ page, demo }) => {
  await demo.open('/onboard?sample=1');
  await expect(page.getByLabel('Legal business name')).toHaveValue('Juniper Home Services LLC');
  await expect(field(page, 'Tax ID')).toHaveValue('12-3456789');
  await expect(stepper(page).getByRole('button')).toHaveCount(6);
  for (const button of await stepper(page).getByRole('button').all()) await expect(button).toBeEnabled();
  await expect(page.getByLabel('Legal business name')).not.toHaveValue('');
  // Without ?sample=1 the form is empty and only the first step is open.
  await demo.open('/onboard');
  await page.evaluate(() => window.sessionStorage.clear());
  await page.reload();
  await expect(page.getByLabel('Legal business name')).toHaveValue('');
  await expect(stepper(page).getByRole('button', { name: 'Brand', exact: true })).toBeDisabled();

  // A half written registration survives a reload of the tab.
  await demo.open('/onboard');
  await page.getByLabel('Legal business name').fill('Birch Law Office PLLC');
  await field(page, 'Tax ID').fill('98-7654321');
  await page.getByRole('button', { name: 'Fill with sample data' }).click();
  await goTo(page, STEP.brand);
  await page.getByLabel('Brand name').fill('Birch Law');
  await page.reload();
  await expect(page.getByRole('heading', { level: 2, name: '2. Brand' })).toBeVisible();
  await expect(page.getByLabel('Brand name')).toHaveValue('Birch Law');
  await goTo(page, STEP.identity);
  await expect(page.getByLabel('Legal business name')).toHaveValue('Juniper Home Services LLC');
  await expect(stepper(page).getByRole('button', { name: 'Review', exact: true })).toBeEnabled();
});
