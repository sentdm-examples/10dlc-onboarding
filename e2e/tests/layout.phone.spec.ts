import type { Page } from '@playwright/test';
import { campaignId } from '../support/api';
import { PROFILE } from '../support/env';
import { expect, test } from '../support/test';
import { goTo, openReview, openSample, STEP } from '../support/wizard';

// The phone: Chrome on a Pixel 7 at 390 by 844 with touch. No page is wider than the screen, and everything can be done by touch.

async function fits(page: Page, what: string) {
  await expect(page.locator('footer.foot p')).not.toHaveText('');
  const spill = await page.evaluate(() => ({ page: document.documentElement.scrollWidth - document.documentElement.clientWidth, body: document.body.scrollWidth - document.documentElement.clientWidth }));
  expect(spill.page, `${what} is wider than the screen`).toBeLessThanOrEqual(0);
  expect(spill.body, `${what} has content wider than the screen`).toBeLessThanOrEqual(0);
  // Nothing sticks out on the right, whatever the page scrolls.
  const outside = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    return [...document.querySelectorAll('main *')]
      .filter((element) => {
        if (element.closest('pre, .table-wrap')) return false;
        const box = element.getBoundingClientRect();
        return box.width > 0 && box.right > width + 1;
      })
      .map((element) => `${element.tagName.toLowerCase()}.${element.className}`)
      .slice(0, 5);
  });
  expect(outside, `${what}: elements past the right edge`).toEqual([]);
}

test('no page is wider than the phone', async ({ page, demo }) => {
  expect(page.viewportSize()).toEqual({ width: 390, height: 844 });
  await demo.open('/');
  await expect(page.getByTestId('board-row')).toHaveCount(10);
  await demo.row('Harbor Bike Repair').getByText('What this means and what to do').click();
  await fits(page, 'the board');
  await demo.open('/?view=present');
  await expect(page.getByTestId('board-row')).toHaveCount(10);
  await fits(page, 'the board in the presentation view');
  await demo.open('/checklist');
  await fits(page, 'the checklist');
  await page.getByRole('group', { name: 'Quick choices' }).getByRole('button', { name: 'GB' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'GB ALPHANUMERIC' })).toBeVisible();
  await fits(page, 'the GB checklist');
  await demo.open('/activity');
  await fits(page, 'the activity page');
  await demo.open('/sign-in');
  await fits(page, 'the sign in page');
  const id = await campaignId(page, 'harbor');
  await demo.open(`/campaigns?profile=${PROFILE.harbor}&campaign=${id}`);
  await expect(page.getByTestId('editor')).toBeVisible();
  await page.getByLabel('Messages per day').fill('5000');
  await expect(page.getByTestId('plan-errors')).toBeVisible();
  await fits(page, 'the campaign editor');
  await demo.open(`/campaigns?profile=${PROFILE.cedar}`);
  await fits(page, 'the campaigns of a declined business');
});

test('every step of the wizard fits the phone, and the request scrolls inside its own box', async ({ page, demo }) => {
  await demo.open('/onboard');
  await fits(page, 'the first step');
  await openSample(page);
  for (const step of [STEP.identity, STEP.brand, STEP.useCase, STEP.samples, STEP.consent]) {
    await goTo(page, step);
    await fits(page, `the step ${step}`);
  }
  await openReview(page);
  await fits(page, 'the review');
  const request = page.getByTestId('curl');
  const box = await request.evaluate((element) => ({ scroll: element.scrollWidth, client: element.clientWidth, x: element.scrollLeft }));
  expect(box.scroll).toBeGreaterThan(box.client);
  expect(box.x).toBe(0);
  await page.getByTestId('submit').click();
  await expect(page.getByTestId('result')).toBeVisible();
  await fits(page, 'the page after filing');
});

test('a registration is filed and moved along by touch', async ({ page, demo }) => {
  await demo.open('/onboard');
  await openSample(page);
  await page.getByRole('navigation', { name: 'Steps' }).getByRole('button', { name: STEP.review, exact: true }).tap();
  await expect(page.getByTestId('review')).toBeVisible();
  // Every control on the page is big enough to hit: at least 24 by 24 CSS pixels, the WCAG 2.2 minimum.
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('main button, main a, main input, main select, main textarea, main summary')]
      .filter((element) => !element.closest('p, li') || element.matches('button, input, select, textarea'))
      .map((element) => ({ name: (element.textContent || element.getAttribute('aria-label') || element.tagName).slice(0, 30), box: element.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && (box.width < 24 || box.height < 24))
      .map(({ name }) => name),
  );
  expect(small).toEqual([]);
  await page.getByTestId('submit').tap();
  await expect(page.getByTestId('result').getByTestId('stage')).toHaveText('In review');
  await page.getByText('Review simulator for the mock of Sent').tap();
  await page.getByRole('button', { name: 'Move the review one step' }).tap();
  await expect(page.getByRole('status').filter({ hasText: 'The carriers approved the campaign.' })).toBeVisible();
  await page.getByRole('link', { name: 'See the status board' }).tap();
  await expect(demo.row('Birch Law Office').getByTestId('stage')).toHaveText('Getting a number');
  await page.getByRole('button', { name: /^Needs you/ }).tap();
  await expect(page.getByTestId('board-row')).toHaveCount(2);
});
