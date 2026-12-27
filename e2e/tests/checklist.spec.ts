import { expect, test } from '../support/test';

// The checklist: what a market asks for before anyone registers, built from the compliance catalog of Sent.

test('the US checklist has the four groups of a 10DLC registration, starts empty, and its ticks stay in the tab', async ({ page, demo }) => {
  await demo.open('/checklist');
  await expect(page.getByRole('heading', { level: 2, name: 'US TEN_DLC' })).toBeVisible();
  await expect(page.getByTestId('source')).toHaveText('Read from your Sent account.');
  for (const group of ['Business identity', 'Brand', 'Campaign', 'Messages and consent']) await expect(page.getByRole('group', { name: group })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Documents' })).toHaveCount(0);
  await expect(page.getByTestId('progress')).toHaveText('0 of 45 ready');
  await expect(page.getByRole('group', { name: 'Business identity' }).getByRole('checkbox', { name: /^Legal name required/ })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Messages and consent' }).getByRole('checkbox', { name: /^A reply to START/ })).toBeVisible();
  // The costs and the time come with their sources.
  await expect(page.getByTestId('facts-panel').getByRole('heading', { name: 'What this costs and how long it takes' })).toBeVisible();

  // Ticks stay in the tab: across a country change and a reload.
  await demo.open('/checklist');
  const item = page.getByRole('checkbox', { name: /^Brand name is how customers know you/ });
  await item.check();
  await page.getByRole('checkbox', { name: /^The website is live and public/ }).check();
  await expect(page.getByTestId('progress')).toHaveText('2 of 45 ready');
  await expect(page.getByRole('progressbar', { name: 'US TEN_DLC' })).toHaveAttribute('value', '2');

  await page.getByRole('group', { name: 'Quick choices' }).getByRole('button', { name: 'GB' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'GB ALPHANUMERIC' })).toBeVisible();
  await expect(page.getByTestId('progress')).toHaveText('0 of 9 ready');
  await page.getByRole('group', { name: 'Quick choices' }).getByRole('button', { name: 'US' }).click();
  await expect(page.getByTestId('progress')).toHaveText('2 of 45 ready');
  await expect(item).toBeChecked();

  await page.reload();
  await expect(page.getByTestId('progress')).toHaveText('2 of 45 ready');
  await expect(item).toBeChecked();
  // A new tab starts empty: nothing is kept across tabs.
  const fresh = await page.context().newPage();
  await fresh.goto('/checklist');
  await expect(fresh.getByTestId('progress')).toHaveText('0 of 45 ready');
});

test('Great Britain asks for documents and its sender id answers', async ({ page, demo }) => {
  await demo.open('/checklist');
  await page.getByLabel('Country code').fill('gb');
  await page.getByRole('button', { name: 'Show the checklist' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'GB ALPHANUMERIC' })).toBeVisible();
  const documents = page.getByRole('group', { name: 'Documents' });
  await expect(documents.getByRole('checkbox', { name: /^LOA_UK/ })).toBeVisible();
  await expect(documents.getByRole('checkbox', { name: /^MEF_Registry_Screenshot/ })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Market answers' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Business identity' })).toHaveCount(0);
  await expect(page.getByTestId('progress')).toHaveText('0 of 9 ready');
  await documents.getByRole('checkbox', { name: /^LOA_UK/ }).check();
  await expect(page.getByTestId('progress')).toHaveText('1 of 9 ready');
});

test('a country code that is not two letters is ignored, and an unknown one says so', async ({ page, demo }) => {
  await demo.open('/checklist');
  const code = page.getByLabel('Country code');
  for (const bad of ['1x', 'u', '']) {
    await code.fill(bad);
    await page.getByRole('button', { name: 'Show the checklist' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'US TEN_DLC' })).toBeVisible();
    await expect(page.getByTestId('progress')).toHaveText('0 of 45 ready');
  }
  // The field takes two characters at most.
  await code.fill('usa');
  await expect(code).toHaveValue('us');
  await code.fill('zz');
  await page.getByRole('button', { name: 'Show the checklist' }).click();
  await expect(page.getByText('The catalog lists no sender type for ZZ on SMS.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'US TEN_DLC' })).toHaveCount(0);
});
