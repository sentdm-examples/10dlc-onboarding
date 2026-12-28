import type { Locator, Page } from '@playwright/test';
import { campaignId } from '../support/api';
import { PROFILE } from '../support/env';
import { expect, test } from '../support/test';
import { goTo, openSample, STEP } from '../support/wizard';

// Safari on macOS tabs to form controls only, unless a system setting is on, so these keyboard specs run there on every browser but WebKit.
test.beforeEach(({ browserName }) => {
  test.skip(browserName === 'webkit' && process.platform === 'darwin', 'Safari on macOS does not tab to links and buttons by default');
});

// The console works from the keyboard alone: a skip link, a sensible tab order, Enter and Space on every control, and a focus ring that can be seen.

// What the focused element is called: its label, its text or its name.
const focusedName = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null;
    if (!element) return '';
    const labelled = (element as HTMLInputElement).labels?.[0]?.textContent;
    return (element.getAttribute('aria-label') ?? labelled ?? element.textContent ?? '').replace(/\s+/g, ' ').trim();
  });

async function tabs(page: Page, count: number): Promise<string[]> {
  const names: string[] = [];
  for (let i = 0; i < count; i++) {
    await page.keyboard.press('Tab');
    names.push(await focusedName(page));
  }
  return names;
}

// A focus ring is drawn: an outline at least two pixels wide that is not turned off.
async function ringOf(target: Locator) {
  // Firefox draws a focus ring for script focus only after a key was used, so a key is pressed first.
  await target.page().keyboard.press('Tab');
  await target.focus();
  const ring = await target.evaluate((element) => {
    const style = getComputedStyle(element);
    return { style: style.outlineStyle, width: Number.parseFloat(style.outlineWidth) };
  });
  expect(ring.style).not.toBe('none');
  expect(ring.width).toBeGreaterThanOrEqual(2);
}

test('the skip link is the first stop, appears when focused, and moves focus to the content', async ({ page, demo }) => {
  await demo.open('/');
  const skip = page.getByRole('link', { name: 'Skip to the content' });
  const hidden = await skip.boundingBox();
  expect(hidden === null || hidden.y < 0).toBe(true);
  await page.keyboard.press('Tab');
  await expect(skip).toBeFocused();
  await expect.poll(async () => (await skip.boundingBox())?.y ?? -1).toBeGreaterThanOrEqual(0);
  await ringOf(skip);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#main$/);
  await expect(page.locator('main#main')).toBeFocused();
  // The next stop after the skip is inside the page and not the navigation again.
  await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.activeElement?.closest('main') !== null)).toBe(true);
});

test('the tab order goes through the navigation and then the wizard in reading order', async ({ page, demo }) => {
  await demo.open('/onboard');
  await expect(page.getByTestId('owner')).toBeVisible();
  const names = await tabs(page, 11);
  expect(names.slice(0, 7)).toEqual(['Skip to the content', '10DLC onboarding', 'Status', 'Register', 'Checklist', 'Campaigns', 'Activity']);
  expect(names[7]).toContain('Register for');
  expect(names[8]).toContain('Business identity');
  expect(names[9]).toBe('Legal business name required');
  expect(names[10]).toBe('Business type required');
  // The steps that are not open yet are skipped, not stops that do nothing.
  expect(names).not.toContain('Brand');
  await ringOf(page.getByLabel('Business type'));
  // Shift Tab goes back the same way.
  await page.keyboard.press('Shift+Tab');
  expect(await focusedName(page)).toBe('Legal business name required');
});

test('Enter and Space work on the filters, the details, the refresh button, the checklist and the editor', async ({ page, demo }) => {
  await demo.open('/');
  await expect(page.getByTestId('board-row')).toHaveCount(10);
  const needs = page.getByRole('button', { name: 'Needs you 3' });
  await needs.focus();
  await ringOf(needs);
  await page.keyboard.press('Enter');
  await expect(needs).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('board-row')).toHaveCount(3);
  const live = page.getByRole('button', { name: 'Live 4' });
  await live.focus();
  await page.keyboard.press('Space');
  await expect(live).toHaveAttribute('aria-pressed', 'true');
  await expect(needs).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('board-row')).toHaveCount(4);

  await page.getByRole('button', { name: 'All 10' }).click();
  const summary = demo.row('Harbor Bike Repair').getByText('What this means and what to do');
  await page.keyboard.press('Shift');
  await summary.focus();
  await ringOf(summary);
  await page.keyboard.press('Enter');
  await expect(demo.row('Harbor Bike Repair').locator('details')).toHaveAttribute('open', '');
  await page.keyboard.press('Space');
  await expect(demo.row('Harbor Bike Repair').locator('details')).not.toHaveAttribute('open', '');

  await demo.advance(PROFILE.juniper);
  const refresh = page.getByRole('button', { name: 'Refresh' });
  await refresh.focus();
  await page.keyboard.press('Enter');
  await expect(demo.row('Juniper Home Services').getByTestId('stage')).toHaveText('Getting a number');

  // The checklist and the editor.
  await demo.open('/checklist');
  const box = page.getByRole('checkbox', { name: /^The website is live and public/ });
  await box.focus();
  await ringOf(box);
  await page.keyboard.press('Space');
  await expect(box).toBeChecked();
  await expect(page.getByTestId('progress')).toHaveText('1 of 45 ready');
  await page.keyboard.press('Space');
  await expect(box).not.toBeChecked();
  const gb = page.getByRole('group', { name: 'Quick choices' }).getByRole('button', { name: 'GB' });
  await gb.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: 'GB ALPHANUMERIC' })).toBeVisible();

  const id = await campaignId(page, 'harbor');
  await demo.open(`/campaigns?profile=${PROFILE.harbor}`);
  const edit = page.getByRole('button', { name: 'Edit this campaign' });
  await edit.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: 'Edit the campaign' })).toBeFocused();
  await expect(edit).toHaveAttribute('aria-pressed', 'true');
  expect(id).toBeTruthy();
});

test('focus lands on the step heading after Next, Back and the step buttons', async ({ page, demo }) => {
  await demo.open('/onboard');
  await openSample(page);
  const next = page.getByRole('button', { name: 'Next', exact: true });
  await next.focus();
  await ringOf(next);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: '2. Brand' })).toBeFocused();
  await next.focus();
  await page.keyboard.press('Space');
  await expect(page.getByRole('heading', { level: 2, name: '3. Campaign use case' })).toBeFocused();
  const back = page.getByRole('button', { name: 'Back', exact: true });
  await back.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 2, name: '2. Brand' })).toBeFocused();
  // The heading is a place to start reading from: Tab goes on to the first field of the step.
  await page.keyboard.press('Tab');
  expect(await focusedName(page)).toBe('Brand name required');
  await goTo(page, STEP.review);
  await page.keyboard.press('Shift');
  await page.getByRole('button', { name: 'Copy the request' }).focus();
  await ringOf(page.getByRole('button', { name: 'Copy the request' }));
});
