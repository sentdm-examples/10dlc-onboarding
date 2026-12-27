import { expect, type Page } from '@playwright/test';

// The steps of the registration wizard, as the person sees them.
export const STEP = { identity: 'Business identity', brand: 'Brand', useCase: 'Campaign use case', samples: 'Sample messages', consent: 'Consent and replies', review: 'Review' } as const;

export const stepper = (page: Page) => page.getByRole('navigation', { name: 'Steps' });

export async function goTo(page: Page, title: string) {
  await stepper(page).getByRole('button', { name: title, exact: true }).click();
  await expect(page.getByRole('heading', { level: 2, name: new RegExp(`^\\d\\. ${title}$`) })).toBeFocused();
}

// Opens the wizard with the fictional sample business filled in. The page picks the first business without a market (Birch Law Office) once it has read the account.
export async function openSample(page: Page, query = 'sample=1') {
  await page.goto(`/onboard?${query}`);
  await expect(page.getByLabel('Legal business name')).toHaveValue('Juniper Home Services LLC');
  await expect(page.getByTestId('owner')).toHaveValue(/^e0000006/);
}

export async function openReview(page: Page) {
  await goTo(page, STEP.review);
  await expect(page.getByTestId('review')).toBeVisible();
}

// A field by its label. A required field carries the word "required" in its label, so an exact name needs it too.
export const field = (page: Page, label: string) => page.getByLabel(new RegExp(`^${label}( required)?$`));
