import { createSessionCodec } from '../../src/sessions';
import { expect, PASSWORD, PW_APP, ready, SESSION_SECRET, test } from '../support/qa';

test.use({ baseURL: PW_APP });

const cookieFor = (age: number) => {
  const req = new Request(`${PW_APP}/api/session`);
  return createSessionCodec(SESSION_SECRET).issue(req, Date.now() - age).split(';')[0] as string;
};

async function signIn(page: import('@playwright/test').Page, password = PASSWORD) {
  await page.goto('/');
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
}

test('every protected route refuses a visitor without a session, public ones say only what they must', async ({ page, allow }) => {
  allow.push(/401/);
  const protectedRoutes: [string, string, unknown?][] = [
    ['GET', '/api/catalog'], ['GET', '/api/board'], ['GET', '/api/profiles'], ['GET', '/api/market'], ['POST', '/api/validate', {}], ['POST', '/api/register', {}], ['POST', '/api/campaigns/plan', {}],
    ['PATCH', '/api/campaigns/c0000001-0000-4000-8000-000000000000', {}], ['GET', '/api/events'], ['POST', '/api/mock/advance', {}], ['POST', '/api/mock/scenario', {}], ['POST', '/api/mock/reset', {}],
  ];
  for (const [method, path, data] of protectedRoutes) {
    const r = await page.request.fetch(`${PW_APP}${path}`, { method, data: data as never });
    expect(r.status(), `${method} ${path}`).toBe(401);
    expect(await r.json()).toEqual({ error: 'sign_in', message: 'Sign in first.' });
  }
  const s = await (await page.request.get(`${PW_APP}/api/session`)).json();
  expect(s).toMatchObject({ authRequired: true, signedIn: false });
  const text = JSON.stringify(s);
  expect(text).not.toContain('mock_key');
  expect(text).not.toContain('whsec_');
  // the webhook is public by design and checks its signature instead
  expect((await page.request.post(`${PW_APP}/webhooks/sent`, { data: '{}' })).status()).toBe(401);
  expect((await page.request.get(`${PW_APP}/healthz`)).status()).toBe(200);
  // pages that need a session lead to the sign in page
  for (const path of ['/', '/onboard', '/checklist', '/campaigns', '/activity']) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/sign-in$/);
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    // none of the account shows through
    await expect(page.locator('body')).not.toContainText('Birch Law Office');
  }
});

test('wrong password, then the right one, then sign out', async ({ page, context, allow }) => {
  allow.push(/401/);
  await signIn(page, 'wrong horse');
  await expect(page.getByRole('alert').filter({ hasText: 'The password is not right.' })).toBeVisible();
  await expect(page.getByLabel('Password')).toHaveAttribute('aria-invalid', 'true');
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Where each registration stands' })).toBeVisible();
  const cookies = await context.cookies();
  const c = cookies.find((x) => x.name === 'onboarding_session');
  expect(c?.httpOnly).toBe(true);
  expect(c?.sameSite).toBe('Lax');
  expect(c?.path).toBe('/');
  expect(c?.value).not.toContain(PASSWORD);
  await ready(page);
  await expect(page.getByTestId('board-row').first()).toBeVisible();
  // back and forward, reload keep the session
  await page.goto('/activity');
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Where each registration stands' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Where each registration stands' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  expect((await context.cookies()).find((x) => x.name === 'onboarding_session')?.value ?? '').toBe('');
  expect((await page.request.get(`${PW_APP}/api/board`)).status()).toBe(401);
  // the browser back button after sign out does not reveal the board
  await page.goBack();
  await expect(page.locator('body')).not.toContainText('Birch Law Office');
});

test('an expired or forged session is refused, also in the middle of a visit', async ({ page, context, allow }) => {
  allow.push(/401/);
  const expired = cookieFor(13 * 3600_000);
  await context.addCookies([{ name: 'onboarding_session', value: expired.split('=')[1] as string, url: PW_APP }]);
  expect((await page.request.get(`${PW_APP}/api/board`)).status()).toBe(401);
  await page.goto('/');
  await expect(page).toHaveURL(/\/sign-in$/);
  // forged: right shape, wrong signature
  const forged = `${Date.now() + 3600_000}.${'A'.repeat(43)}`;
  await context.addCookies([{ name: 'onboarding_session', value: forged, url: PW_APP }]);
  expect((await page.request.get(`${PW_APP}/api/board`)).status()).toBe(401);
  // a valid one, then it expires while the board is open
  const fresh = cookieFor(0);
  await context.addCookies([{ name: 'onboarding_session', value: fresh.split('=')[1] as string, url: PW_APP }]);
  await page.goto('/');
  await ready(page);
  await expect(page.getByTestId('board-row').first()).toBeVisible();
  await context.addCookies([{ name: 'onboarding_session', value: expired.split('=')[1] as string, url: PW_APP }]);
  await page.getByRole('button', { name: 'Refresh' }).click();
  // The person is taken to the sign in page, not left with a raw error
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.locator('p.notice.bad')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
  // signing in again works
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Where each registration stands' })).toBeVisible();
});

test('a first visit to a protected page logs no error before the sign in page', async ({ page }) => {
  // no allow list: a refused request in the console would fail the test
  await page.goto('/');
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await page.waitForTimeout(500);
});

test('sign in is rate limited and cross site posts are refused', async ({ page, allow }) => {
  allow.push(/401|429|403/);
  const codes: number[] = [];
  for (let i = 0; i < 12; i++) codes.push((await page.request.post(`${PW_APP}/api/session`, { data: { password: `nope ${i}` } })).status());
  expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
  expect(codes.slice(10)).toEqual([429, 429]);
  const r = await page.request.post(`${PW_APP}/api/session`, { data: { password: PASSWORD }, headers: { origin: 'https://evil.example' } });
  expect([403, 429]).toContain(r.status());
});

test('a signed in visitor can use the console end to end', async ({ page }) => {
  await signIn(page);
  await expect(page.getByTestId('board-row').first()).toBeVisible();
  for (const [link, heading] of [['Register', 'US 10DLC registration'], ['Checklist', 'What a market asks for before you register'], ['Campaigns', 'Correct a campaign'], ['Activity', 'Status changes Sent reported']] as const) {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: link }).click();
    await expect(page.getByRole('heading', { level: 1, name: new RegExp(heading) })).toBeVisible();
  }
});
