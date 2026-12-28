import { PROFILE } from '../support/env';
import { expect, test } from '../support/test';
import { field, goTo, STEP } from '../support/wizard';

// A person can start typing before the console has finished its first reads. Every read the wizard makes on mount is held back here for a while, the person types, and
// the answers then land. What was typed has to survive, whatever step it is on, and a step change while a read is in flight has to keep it too.

const HOLD_MS = 1500;
const DATA = /\/api\/(profiles|market|catalog)/;

async function holdReads(page: import('@playwright/test').Page) {
  await page.route(DATA, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, HOLD_MS));
    await route.continue().catch(() => undefined);
  });
}

const EDITS: { step: string; label: string; value: string }[] = [
  { step: STEP.identity, label: 'Legal business name', value: 'Typed Legal Name LLC' },
  { step: STEP.identity, label: 'Tax ID', value: '98-7654321' },
  { step: STEP.identity, label: 'Street address', value: '1 Typed Street' },
  { step: STEP.identity, label: 'City', value: 'Typedville' },
  { step: STEP.identity, label: 'State', value: 'WA' },
  { step: STEP.identity, label: 'Postal code', value: '98101' },
  { step: STEP.brand, label: 'Brand name', value: 'Typed Brand' },
  { step: STEP.brand, label: 'Website', value: 'https://typed.example.com' },
  { step: STEP.brand, label: 'Contact name', value: 'Typed Person' },
  { step: STEP.brand, label: 'Contact email', value: 'typed@example.com' },
  { step: STEP.brand, label: 'Contact phone', value: '+12125550188' },
  { step: STEP.useCase, label: 'Campaign description', value: 'Typed description of a campaign that is longer than forty characters.' },
  { step: STEP.useCase, label: 'Messages per day', value: '777' },
  { step: STEP.consent, label: 'How people opt in', value: 'Typed consent narrative. The box is unchecked by default. Consent is not a condition of purchase.' },
  { step: STEP.consent, label: 'Opt in keywords', value: 'START,TYPED' },
  { step: STEP.consent, label: 'Reply to START', value: 'Typed Brand: typed reply to start. Reply HELP for help, STOP to opt out. Msg & data rates may apply. Msg frequency may vary.' },
  { step: STEP.consent, label: 'Privacy policy link', value: 'https://typed.example.com/privacy' },
];

test('what is typed on every step while the first reads are in flight survives their answers', async ({ page, demo }) => {
  await holdReads(page);
  await page.goto('/onboard?sample=1');
  await expect(field(page, 'Legal business name')).toHaveValue('Juniper Home Services LLC');
  // Typed at once, twice for some, before any answer has landed.
  for (const edit of EDITS) {
    await goTo(page, edit.step);
    await field(page, edit.label).fill('first try');
    await field(page, edit.label).fill(edit.value);
  }
  // Let every held answer land: the owner is picked once the market of the organization has been read.
  await expect(page.getByTestId('owner')).toHaveValue(PROFILE.birch, { timeout: 15_000 });
  await page.waitForLoadState('networkidle');
  for (const edit of EDITS) {
    await goTo(page, edit.step);
    await expect(field(page, edit.label), `${edit.label} after the answers`).toHaveValue(edit.value);
  }
  void demo;
});

test('typing on a blank wizard keeps the text when the owner is picked and the steps are decided', async ({ page }) => {
  await holdReads(page);
  await page.goto('/onboard');
  await field(page, 'Legal business name').fill('Typed Before The Answers LLC');
  await field(page, 'Tax ID').fill('11-1111111');
  await expect(page.getByTestId('owner')).toHaveValue(PROFILE.birch, { timeout: 15_000 });
  await page.waitForLoadState('networkidle');
  await expect(field(page, 'Legal business name')).toHaveValue('Typed Before The Answers LLC');
  await expect(field(page, 'Tax ID')).toHaveValue('11-1111111');
  await expect(page.getByRole('heading', { level: 2, name: '1. Business identity' })).toBeVisible();
});

test('Next and Back while a read is in flight keep what was typed and the step that was chosen', async ({ page }) => {
  await holdReads(page);
  await page.goto('/onboard?sample=1');
  await expect(field(page, 'Legal business name')).toHaveValue('Juniper Home Services LLC');
  await field(page, 'Legal business name').fill('Moved While Reading LLC');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: '2. Brand' })).toBeVisible();
  await field(page, 'Brand name').fill('Moved Brand');
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: '2. Brand' })).toBeVisible();
  await expect(page.getByTestId('owner')).toHaveValue(PROFILE.birch, { timeout: 15_000 });
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('heading', { level: 2, name: '2. Brand' })).toBeVisible();
  await expect(field(page, 'Brand name')).toHaveValue('Moved Brand');
  await goTo(page, STEP.identity);
  await expect(field(page, 'Legal business name')).toHaveValue('Moved While Reading LLC');
});

test('while the read of the business that is picked as the default is in flight, the identity step stays and what is typed is kept', async ({ page }) => {
  // The organization is read at once, and so shows a market. The read of the first business that has not started is held back.
  await page.route(/\/api\/market\?profile=/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, HOLD_MS));
    await route.continue().catch(() => undefined);
  });
  // Every title the step shows is written down, so a step that shows for a moment and goes again is seen however short or long it stays.
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { seen: string[] }).seen = seen;
    new MutationObserver(() => {
      const title = document.querySelector('#step-title')?.textContent;
      if (title && seen[seen.length - 1] !== title) seen.push(title);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  await page.goto('/onboard');
  await expect(page.getByTestId('owner')).toHaveValue(PROFILE.birch);
  await expect(page.getByRole('heading', { level: 2, name: '1. Business identity' })).toBeVisible();
  await page.waitForTimeout(HOLD_MS + 500);
  expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual(['1. Business identity']);
  await field(page, 'Legal business name').fill('Typed While The Default Loads LLC');
  await page.waitForTimeout(HOLD_MS);
  await page.waitForLoadState('networkidle');
  await expect(field(page, 'Legal business name')).toHaveValue('Typed While The Default Loads LLC');
  await expect(page.getByRole('heading', { level: 2, name: '1. Business identity' })).toBeVisible();
});

test('a field that already has the cursor keeps it when the step heading would take focus', async ({ page }) => {
  await page.goto('/onboard?sample=1');
  await expect(field(page, 'Legal business name')).toHaveValue('Juniper Home Services LLC');
  await page.waitForLoadState('networkidle');
  // Click a step button and put the cursor in a field in the same task, before the frame in which the heading takes focus.
  await page.evaluate(() => {
    const step = document.querySelector<HTMLButtonElement>('nav[aria-label="Steps"] button[aria-current="step"]');
    const input = document.querySelector<HTMLInputElement>('#w-legal_name');
    step?.click();
    input?.focus();
  });
  await expect(field(page, 'Legal business name')).toBeFocused();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.type('Typed straight after the step button');
  await expect(field(page, 'Legal business name')).toHaveValue('Typed straight after the step button');
});
