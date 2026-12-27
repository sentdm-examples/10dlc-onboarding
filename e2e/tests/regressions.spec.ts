import { WEBHOOK_SECRET } from '../support/env';
import { expect, test } from '../support/test';
import { channelBody, sign } from '../support/webhook';
import { field, STEP } from '../support/wizard';

// Defects found by an independent pass over the console, each pinned by a test that failed before the fix.

test('the wizard picks the first business to register for before it shows any step, so the campaign only steps never flash', async ({ page }) => {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    new MutationObserver(() => {
      const title = document.querySelector('#step-title')?.textContent;
      if (title && seen[seen.length - 1] !== title) seen.push(title);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto('/onboard');
  await expect(page.getByTestId('owner')).toHaveValue(/^e0000006/);
  await expect(page.getByRole('heading', { level: 2, name: '1. Business identity' })).toBeVisible();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual(['1. Business identity']);
  // what is typed right after the first read is kept
  await field(page, 'Legal business name').fill('Birch Law Office PLLC');
  await page.waitForTimeout(500);
  await expect(field(page, 'Legal business name')).toHaveValue('Birch Law Office PLLC');
});

test('starting the mock over also empties the activity page, so it agrees with the board', async ({ page, demo }) => {
  const body = channelBody();
  const signed = sign(body, { secret: WEBHOOK_SECRET });
  expect((await page.request.post('/webhooks/sent', { data: signed.data, headers: signed.headers })).status()).toBe(200);
  await demo.open('/activity');
  await expect(page.getByTestId('event-row')).toHaveCount(1);
  await demo.reset();
  await demo.open('/activity');
  await expect(page.getByTestId('no-events')).toBeVisible();
});

test('a console that cannot be reached is said in words, not as the browser words it', async ({ page, context, demo }) => {
  await demo.open('/onboard?sample=1');
  await page.getByRole('navigation', { name: 'Steps' }).getByRole('button', { name: STEP.review, exact: true }).click();
  await context.setOffline(true);
  await page.getByTestId('submit').click();
  await expect(page.getByTestId('failure')).toContainText('The console could not be reached. Check your connection and that the console is still running, then try again.');
  await expect(page.getByTestId('failure')).not.toContainText('Failed to fetch');
  await context.setOffline(false);
});

test('a rate limit says how long to wait, read from its own window', async ({ page }) => {
  let message = '';
  let retry = 0;
  for (let attempt = 0; attempt < 300 && !message; attempt++) {
    const answer = await page.request.get('/api/session');
    if (answer.status() === 429) {
      message = ((await answer.json()) as { error: string }).error;
      retry = Number(answer.headers()['retry-after']);
    }
  }
  expect(message).toMatch(/^Too many requests\. Try again in \d+ seconds?\.$|^Too many requests\. Try again in 1 minute\.$/);
  expect(retry).toBeGreaterThan(0);
  expect(retry).toBeLessThanOrEqual(60);
});
