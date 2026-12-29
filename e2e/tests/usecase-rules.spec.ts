import { expect, f, goStep, reset, STEP, test, APP } from '../support/qa';

async function open(page: import('@playwright/test').Page) {
  await reset(page);
  await page.goto('/healthz');
  await page.evaluate(() => sessionStorage.clear());
  const settled = page.waitForResponse((r) => r.url().includes('/api/market?profile=e0000006'));
  await page.goto('/onboard?sample=1');
  await settled;
  await expect(f(page, 'Legal business name')).toHaveValue('Juniper Home Services LLC');
  await page.waitForLoadState('networkidle');
}
const box = (page: import('@playwright/test').Page, name: string) => page.getByTestId('use-cases').getByRole('checkbox', { name: new RegExp(`^${name}\\b`) });

test('use case rules in the wizard', async ({ page }) => {
  await open(page);
  await goStep(page, STEP.useCase);
  // none chosen
  await box(page, 'ACCOUNT_NOTIFICATION').uncheck();
  await box(page, 'CUSTOMER_CARE').uncheck();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('No use case is chosen.')).toBeVisible();
  await expect(page.getByText('Choose one to five use cases that match the messages you send.')).toBeVisible();
  // the derived values are not offered
  await expect(page.getByTestId('use-cases').getByRole('checkbox')).toHaveCount(11);
  await expect(page.getByTestId('use-cases').getByRole('checkbox', { name: /LOW_VOLUME|MIXED/ })).toHaveCount(0);
  // M2M with another use case
  await box(page, 'M2M').check();
  await box(page, 'MARKETING').check();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('M2M must be the only use case of a campaign.')).toBeVisible();
  await expect(page.getByText('Remove the other use cases, or remove M2M.')).toBeVisible();
  await expect(page.getByText('M2M is available only as the sole use case of a standard campaign, which starts at 2,000 messages a day.')).toBeVisible();
  await box(page, 'MARKETING').uncheck();
  await expect(page.getByText('M2M must be the only use case of a campaign.')).toHaveCount(0);
  await expect(page.getByText('M2M is available only as the sole use case')).toBeVisible();
  await f(page, 'Messages per day').fill('2000');
  await expect(page.getByText('M2M is available only as the sole use case')).toHaveCount(0);
  // five at most
  await box(page, 'M2M').uncheck();
  for (const n of ['MARKETING', 'FRAUD_ALERT', '2FA', 'SECURITY_ALERT', 'HIGHER_EDUCATION']) await box(page, n).check();
  await expect(box(page, 'POLLING_VOTING')).toBeDisabled();
  await expect(page.locator('[data-testid="use-cases"] input:checked')).toHaveCount(5);
});

test('sample message rules in the wizard', async ({ page }) => {
  await open(page);
  await goStep(page, STEP.samples);
  const group = (n: string) => page.getByRole('group', { name: n });
  await expect(page.getByTestId('sample-count')).toHaveText('2 of 5 sample messages used.');
  const s1 = group('ACCOUNT_NOTIFICATION').getByLabel(/^Sample message 1( required)?$/);
  // too short
  await s1.fill('Short sample.');
  await s1.blur();
  await expect(page.getByText('The sample message has 13 characters and needs at least 20.')).toBeVisible();
  // too long
  await s1.fill(`Juniper Home Services: ${'x'.repeat(1010)} Reply STOP`);
  await s1.blur();
  await expect(page.getByText(/The sample message has 1\d\d\d characters and may have at most 1024\./)).toBeVisible();
  // warning without brand and STOP
  await s1.fill('Your visit is tomorrow between nine and eleven.');
  await s1.blur();
  await expect(page.getByText('This sample message does not include the brand name (Juniper Home Services) or opt out instructions such as "Reply STOP to opt out".')).toBeVisible();
  // empty
  await s1.fill('');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('The use case ACCOUNT_NOTIFICATION has no sample message.')).toBeVisible();
  await expect(page.getByText('Add at least one example message for each use case.')).toBeVisible();
  // add up to five in all
  await s1.fill('Juniper Home Services: your visit is tomorrow between 9 and 11 am. Reply STOP to opt out.');
  await group('ACCOUNT_NOTIFICATION').getByRole('button', { name: /^Add a sample for/ }).click();
  await group('ACCOUNT_NOTIFICATION').getByRole('button', { name: /^Add a sample for/ }).click();
  await group('CUSTOMER_CARE').getByRole('button', { name: /^Add a sample for/ }).click();
  await expect(page.getByTestId('sample-count')).toHaveText('5 of 5 sample messages used.');
  await expect(group('CUSTOMER_CARE').getByRole('button', { name: /^Add a sample for/ })).toBeDisabled();
  await expect(group('ACCOUNT_NOTIFICATION').getByRole('button', { name: /^Add a sample for/ })).toBeDisabled();
  // blank extra samples are not counted as written, but the next step names them
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: '5. Consent and replies' })).toBeVisible();
  // remove a sample
  await goStep(page, STEP.samples);
  await group('ACCOUNT_NOTIFICATION').getByRole('button', { name: 'Remove sample 3 of ACCOUNT_NOTIFICATION' }).click();
  await expect(page.getByTestId('sample-count')).toHaveText('4 of 5 sample messages used.');
});

test('standard volume with one use case needs two samples', async ({ page }) => {
  await open(page);
  await goStep(page, STEP.useCase);
  await box(page, 'CUSTOMER_CARE').uncheck();
  await f(page, 'Messages per day').fill('2500');
  await expect(page.getByTestId('tier')).toHaveText('Standard volume: 2,000 or more messages a day.');
  await goStep(page, STEP.samples);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('A standard campaign with one use case needs at least two sample messages.')).toBeVisible();
  await expect(page.getByText('Add a second sample message, or lower the volume if it is below 2,000 a day.')).toBeVisible();
  await page.getByRole('group', { name: 'ACCOUNT_NOTIFICATION' }).getByRole('button', { name: /^Add a sample for/ }).click();
  await page.getByRole('group', { name: 'ACCOUNT_NOTIFICATION' }).getByLabel(/^Sample message 2( required)?$/).fill('Juniper Home Services: your technician is on the way. Reply STOP to opt out.');
  await expect(page.getByText('A standard campaign with one use case needs at least two sample messages.')).toHaveCount(0);
  await goStep(page, STEP.review);
  await expect(page.getByTestId('no-errors')).toBeVisible();
  // 1999 is low, and one sample is enough again
  await goStep(page, STEP.useCase);
  await f(page, 'Messages per day').fill('1999');
  await expect(page.getByTestId('tier')).toHaveText('Low volume: below 2,000 messages a day.');
});

test('rules the form cannot reach, through the validate route', async ({ page }) => {
  const sample = (await import('../../src/wizard')).sampleDraft();
  const post = async (campaign: object) => (await page.request.post(`${APP}/api/validate`, { data: { brand: sample.brand, campaign: { ...sample.campaign, ...campaign } } })).json() as Promise<{ campaign: { issues: { path: string; code: string; message: string; severity: string }[] }; ok: boolean }>;
  let r = await post({ use_cases: [{ use_case: 'LOW_VOLUME', sample_messages: ['Juniper Home Services: hi there friends. Reply STOP to opt out.'] }] });
  expect(r.campaign.issues.find((i) => i.code === 'derived_use_case')?.message).toBe('LOW_VOLUME cannot be chosen: Sent derives it from the daily volume and the use cases you supply.');
  r = await post({ use_cases: [{ use_case: 'MIXED', sample_messages: ['Juniper Home Services: hi there friends. Reply STOP to opt out.'] }] });
  expect(r.campaign.issues.find((i) => i.code === 'derived_use_case')?.message).toContain('MIXED cannot be chosen');
  r = await post({ use_cases: [{ use_case: 'NEWSLETTER', sample_messages: ['Juniper Home Services: hi there friends. Reply STOP to opt out.'] }] });
  expect(r.campaign.issues.find((i) => i.code === 'option')?.message).toBe('"NEWSLETTER" is not a use case Sent accepts.');
  r = await post({ use_cases: [] });
  expect(r.ok).toBe(false);
  r = await post({ use_cases: ['MARKETING', 'FRAUD_ALERT', '2FA', 'SECURITY_ALERT', 'HIGHER_EDUCATION', 'M2M'].map((u) => ({ use_case: u, sample_messages: [] })) });
  expect(r.campaign.issues.map((i) => i.code)).toContain('too_many_use_cases');
  r = await post({ use_cases: [{ use_case: 'MARKETING', sample_messages: Array.from({ length: 6 }, (_, i) => `Juniper Home Services: promo number ${i}. Reply STOP to opt out.`) }] });
  expect(r.campaign.issues.find((i) => i.code === 'too_many_samples')?.message).toBe('6 sample messages are listed and the limit is 5 across the campaign.');
  // volume edge cases
  for (const [v, ok] of [['1', true], ['1999', true], ['2000', true], [' 1000 ', true], [1000, true], ['0', false], ['00', false], ['', false], ['１２３', false], ['2147483647', true], ['2147483648', false], ['999999999999999', false], ['9007199254740993', false]] as const) {
    const res = await post({ volume: v as never });
    const bad = res.campaign.issues.some((i) => i.path === 'campaign.volume' && i.severity === 'error');
    expect(bad, `volume ${JSON.stringify(v)}`).toBe(!ok);
  }
});
