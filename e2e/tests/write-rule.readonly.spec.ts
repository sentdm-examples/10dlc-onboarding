import { campaignId } from '../support/api';
import { PROFILE, READONLY_MOCK_URL } from '../support/env';
import { auditBoth } from '../support/axe';
import { expect, test } from '../support/test';
import { goTo, openReview, openSample } from '../support/wizard';

// The write rule of the product: a real key never writes. This console runs the way it runs with a real key (CONSOLE_READ_ONLY=true, against its own mock of Sent):
// the routes that change anything answer 403, the pages offer no button that would, and the mock never receives a POST or a PATCH.

const MESSAGE = 'This console only reads from a real account. Registrations are filed with The Campaign Registry and cannot be taken back, so the console changes nothing. Copy the request shown on the page, or run the demo to try the whole flow.';

test('the session says read only, and the page offers no controls of the mock', async ({ page, demo }) => {
  const session = (await (await page.request.get('/api/session')).json()) as Record<string, unknown>;
  expect(session).toMatchObject({ mode: 'demo', writes: false, readOnly: true, mockControls: false });
  await demo.open('/');
  await expect(page.getByTestId('board-row')).toHaveCount(10);
  await expect(page.getByTestId('mock-panel')).toHaveCount(0);
  await expect(page.getByText('Review simulator')).toHaveCount(0);
  // The first console on this machine is a different server: what this one shows is its own mock.
  expect(demo.mock).toBe(READONLY_MOCK_URL);
  await expect(demo.row('Harbor Bike Repair').getByRole('link', { name: 'See what to fix' })).toBeVisible();
  await expect(demo.row('Harbor Bike Repair').getByRole('link', { name: 'Fix the campaign' })).toHaveCount(0);
});

test('the routes that register, correct or move a review answer 403 writes_disabled', async ({ page, demo }) => {
  const id = await campaignId(page, 'harbor');
  const cases: [string, string, unknown][] = [
    ['POST', '/api/register', { profileId: PROFILE.birch }],
    ['POST', '/api/register', { brand: {}, campaign: {}, campaignOnly: true }],
    ['PATCH', `/api/campaigns/${id}`, { profileId: PROFILE.harbor, edited: { description: 'A new description that is long enough to pass the catalog rule.' } }],
    ['POST', '/api/mock/advance', { profileId: PROFILE.juniper }],
    ['POST', '/api/mock/scenario', { profileId: PROFILE.birch, scenario: 'declined' }],
    ['POST', '/api/mock/reset', {}],
  ];
  for (const [method, path, data] of cases) {
    const answer = await page.request.fetch(path, { method, data });
    expect(answer.status(), `${method} ${path}`).toBe(403);
    expect(await answer.json(), `${method} ${path}`).toEqual({ error: 'writes_disabled', message: MESSAGE });
  }
  // The reads and the checks that change nothing still work.
  expect((await page.request.get('/api/board')).status()).toBe(200);
  expect((await page.request.post('/api/validate', { data: { brand: {}, campaign: {} } })).status()).toBe(200);
  expect((await page.request.post('/api/campaigns/plan', { data: { profileId: PROFILE.harbor, campaignId: id, edited: { volume: '450' } } })).status()).toBe(200);
  expect((await demo.mockRequests()).filter((entry) => entry.method !== 'GET')).toEqual([]);
});

test('the wizard shows no submit button and says why, with the request to copy', async ({ page, demo }) => {
  await demo.open('/onboard');
  await openSample(page);
  await openReview(page);
  await expect(page.getByTestId('no-errors')).toBeVisible();
  const note = page.getByTestId('read-only-submit');
  await expect(note).toContainText('This console only reads from your account.');
  await expect(note).toContainText('A registration is filed with The Campaign Registry and cannot be taken back');
  await expect(note).toContainText('sandbox: true');
  await expect(page.getByTestId('submit')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /File the registration|Add the campaign/ })).toHaveCount(0);
  await expect(page.getByTestId('scenario')).toHaveCount(0);
  await expect(page.getByTestId('curl')).toContainText('"sandbox": true');
  await expect(page.getByRole('button', { name: 'Copy the request' })).toBeVisible();
  await auditBoth(page, 'the read only review');
});

test('the campaign editor shows what would be sent and has no button that sends it', async ({ page, demo }) => {
  const id = await campaignId(page, 'harbor');
  await demo.open(`/campaigns?profile=${PROFILE.harbor}&campaign=${id}`);
  await expect(page.getByTestId('editor')).toBeVisible();
  await page.getByLabel('How people opt in').fill('Customers opt in on harbor-bike-repair.example.com with an optional box that is unchecked by default. Consent is not a condition of purchase.');
  await expect(page.getByTestId('changes')).toHaveText('Only these fields are sent: message_flow.');
  await expect(page.getByTestId('curl')).toContainText('curl -X PATCH');
  await expect(page.getByTestId('read-only-submit')).toContainText('This console only reads from your account, so it does not send the correction.');
  await expect(page.getByTestId('save')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Send the correction' })).toHaveCount(0);
  await auditBoth(page, 'the read only editor');
});

test('after the board, the wizard, the checklist and the editor were used, the mock saw only reads', async ({ page, demo }) => {
  const id = await campaignId(page, 'harbor');
  await demo.open('/');
  await expect(page.getByTestId('board-row')).toHaveCount(10);
  await page.getByRole('button', { name: 'Refresh' }).click();
  await demo.row('Cedar Pet Care').getByText('What this means and what to do').click();
  await demo.open('/onboard?sample=1');
  await openSample(page);
  await goTo(page, 'Consent and replies');
  await page.getByLabel('How people opt in').fill('People tell us they want texts when they call us on the phone.');
  await openReview(page);
  await expect(page.getByTestId('read-only-submit')).toBeVisible();
  await demo.open('/checklist');
  await page.getByRole('group', { name: 'Quick choices' }).getByRole('button', { name: 'GB' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'GB ALPHANUMERIC' })).toBeVisible();
  await demo.open(`/campaigns?profile=${PROFILE.harbor}&campaign=${id}`);
  await page.getByLabel('Messages per day').fill('450');
  await expect(page.getByTestId('changes')).toHaveText('Only these fields are sent: volume.');
  await demo.open('/activity');
  await expect(page.getByRole('heading', { level: 1, name: 'Status changes Sent reported' })).toBeVisible();
  await expect(page.getByTestId('no-events')).toHaveText('No event has arrived yet.');

  const log = await demo.mockRequests();
  expect(log.length).toBeGreaterThan(10);
  expect(log.filter((entry) => entry.method !== 'GET')).toEqual([]);
  expect(log.filter((entry) => entry.method === 'POST' || entry.method === 'PATCH')).toHaveLength(0);
  expect(log.every((entry) => entry.sandbox === false || entry.sandbox === true)).toBe(true);
});
