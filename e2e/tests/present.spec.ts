import type { Page } from '@playwright/test';
import { FOOTER, PRESENT, expect, test } from '../support/test';
import { openReview } from '../support/wizard';

// The presentation view (?view=present) is the business view: the same pages without the controls of the mock, so a screen share never says how it is made.

// The text that is on screen without scrolling, from every visible text node and the accessible names of the controls.
async function aboveTheFold(page: Page): Promise<string> {
  return page.evaluate(() => {
    const height = window.innerHeight;
    const parts: string[] = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent?.trim();
      const parent = node.parentElement;
      if (!text || !parent || parent.closest('script,style')) continue;
      const box = parent.getBoundingClientRect();
      if (box.width > 0 && box.height > 0 && box.top < height && box.bottom > 0) parts.push(text);
    }
    document.querySelectorAll('[aria-label], [title], [placeholder]').forEach((element) => {
      const box = element.getBoundingClientRect();
      if (box.width > 0 && box.top < height && box.bottom > 0) parts.push(element.getAttribute('aria-label') ?? element.getAttribute('title') ?? element.getAttribute('placeholder') ?? '');
    });
    return parts.join('\n');
  });
}

test('the presentation view hides the mode chip and the review simulator and keeps one quiet footer line', async ({ page, demo }) => {
  await demo.open(`/${PRESENT}`);
  await expect(page.getByTestId('board-row').first()).toBeVisible();
  await expect(page.getByTestId('mode')).toHaveCount(0);
  await expect(page.getByTestId('mock-panel')).toHaveCount(0);
  await expect(page.getByText('Review simulator')).toHaveCount(0);
  await expect(page.getByText('Demo: mock of Sent')).toHaveCount(0);
  await expect(page.locator('footer.foot p')).toHaveText(FOOTER);
  await expect(page.locator('footer.foot p')).toHaveCount(1);
  // The normal view of the same page shows both, so the difference is the view and not a missing feature.
  await demo.open('/');
  await expect(page.getByTestId('mode')).toHaveText('Demo: mock of Sent');
  await expect(page.getByTestId('mock-panel')).toBeVisible();
});

test('the words mock and demo are on no page above the fold of the presentation view, and every link keeps the view', async ({ page, demo }) => {
  const word = /\b(mock|demo)\b/i;
  for (const path of ['/', '/onboard?sample=1', '/checklist', '/campaigns', '/activity', '/onboard']) {
    await demo.open(`${path}${path.includes('?') ? '&' : '?'}view=present`);
    await expect(page.getByTestId('mode')).toHaveCount(0);
    const text = await aboveTheFold(page);
    expect(text.length, path).toBeGreaterThan(100);
    expect(text, path).not.toMatch(word);
    expect(await page.title(), path).not.toMatch(word);
  }

  // Every link keeps the presentation view.
  await demo.open(`/${PRESENT}`);
  const links = page.getByRole('navigation', { name: 'Main' }).getByRole('link');
  await expect(links).toHaveCount(5);
  for (const link of await links.all()) await expect(link).toHaveAttribute('href', /view=present$/);
  await expect(page.getByRole('link', { name: '10DLC onboarding' })).toHaveAttribute('href', '/?view=present');
  await demo.row('Birch Law Office').getByRole('link', { name: 'Start the registration' }).click();
  await expect(page).toHaveURL(/\/onboard\?profile=e0000006-0000-4000-8000-000000000000&view=present$/);
  await expect(page.getByTestId('mode')).toHaveCount(0);
});

test('a registration filed from the presentation view has no script to choose and no simulator', async ({ page, demo }) => {
  await demo.open(`/onboard?sample=1&view=present`);
  await expect(page.getByLabel('Legal business name')).toHaveValue('Juniper Home Services LLC');
  await expect(page.getByTestId('fill-sample')).toHaveCount(0);
  await openReview(page);
  await expect(page.getByTestId('scenario')).toHaveCount(0);
  await expect(page.getByText('Script the mock of Sent follows')).toHaveCount(0);
  await page.getByTestId('submit').click();
  const result = page.getByTestId('result');
  await expect(result.getByTestId('stage')).toHaveText('In review');
  await expect(result.getByTestId('mock-panel')).toHaveCount(0);
  await expect(result.getByText('Review simulator')).toHaveCount(0);
  // It followed the default script, which is approval, as the mock log shows.
  const posts = (await demo.mockRequests()).filter((entry) => entry.method === 'POST');
  expect(posts.map((entry) => entry.path)).toEqual(['/v3/channels/sms']);
  await demo.advance('e0000006-0000-4000-8000-000000000000');
  await page.goto('/?view=present');
  await expect(demo.row('Birch Law Office').getByTestId('stage')).toHaveText('Getting a number');
});
