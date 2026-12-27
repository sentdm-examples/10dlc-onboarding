import { campaignId } from '../support/api';
import { PROFILE } from '../support/env';
import { expect, test } from '../support/test';

// The campaign editor: a campaign that Sent sent back is corrected, and the ones that cannot change say why.

test('a campaign that came back shows the reason of Sent next to its editor', async ({ page, demo }) => {
  const id = await campaignId(page, 'harbor');
  await demo.open(`/campaigns?profile=${PROFILE.harbor}&campaign=${id}`);
  await expect(page.getByRole('heading', { name: 'Harbor Bike Repair, US 10DLC' })).toBeVisible();
  const market = page.getByTestId('market');
  await expect(market.getByTestId('stage')).toHaveText('Correction needed');
  await expect(page.getByTestId('reason')).toContainText('Sent says (CHANNEL_002):');
  await expect(page.getByTestId('reason')).toContainText('The reviewer asked for the consent narrative to name the page where people opt in, say that the box starts unchecked, and say that consent is not a condition of purchase.');
  await expect(page.getByTestId('editor')).toBeVisible();
  await expect(page.getByRole('heading', { level: 2, name: 'Edit the campaign' })).toBeVisible();
  await expect(page.getByTestId('campaign')).toHaveCount(1);
  await expect(page.getByTestId('campaign').getByTestId('campaign-status')).toHaveText('ACTION_NEEDED');
  await expect(page.getByText('Nothing changed yet. Only the fields you change are sent')).toBeVisible();
  await expect(page.getByTestId('save')).toBeDisabled();
});

test('only the fields that changed are sent, and the campaign goes back to review', async ({ page, demo }) => {
  const id = await campaignId(page, 'harbor');
  await demo.open(`/campaigns?profile=${PROFILE.harbor}&campaign=${id}`);
  const flow = page.getByLabel('How people opt in');
  await flow.fill('Customers opt in on harbor-bike-repair.example.com by ticking an optional box on the repair booking page. The box is unchecked by default. Consent is not a condition of purchase.');
  await expect(page.getByTestId('changes')).toHaveText('Only these fields are sent: message_flow.');
  const curl = page.getByTestId('curl');
  await expect(curl).toContainText('curl -X PATCH');
  await expect(curl).toContainText(`/v3/channels/sms/US/TEN_DLC/campaigns/${id}`);
  await expect(curl).toContainText('"message_flow"');
  await expect(curl).toContainText('"sandbox": true');
  for (const untouched of ['"description"', '"volume"', '"use_cases"', '"opt_in_message"']) await expect(curl).not.toContainText(untouched);
  await page.getByTestId('save').click();
  await expect(page.getByTestId('saved')).toContainText('Changed: message_flow. The market is now in review');
  await expect(page.getByRole('heading', { level: 2, name: 'Edit the campaign' })).toHaveCount(0);

  const patches = (await demo.mockRequests()).filter((entry) => entry.method === 'PATCH');
  expect(patches).toHaveLength(1);
  const sent = patches[0]?.body as Record<string, unknown>;
  expect(Object.keys(sent).filter((key) => key !== 'sandbox')).toEqual(['message_flow']);
  expect(patches[0]?.status).toBe(200);
  expect(patches[0]?.profileId).toBe(PROFILE.harbor);

  await page.goto('/');
  await expect(demo.row('Harbor Bike Repair').getByTestId('stage')).toHaveText('In review');
});

test('a change of volume tier is stopped before it is sent, and a sample that is too short keeps the button off', async ({ page, demo }) => {
  const id = await campaignId(page, 'harbor');
  await demo.open(`/campaigns?profile=${PROFILE.harbor}&campaign=${id}`);
  await page.getByLabel('Messages per day').fill('5000');
  const errors = page.getByTestId('plan-errors');
  await expect(errors).toContainText('The volume would move the campaign from low to standard volume, and filing with The Campaign Registry locks the tier.');
  await expect(errors).toContainText('Keep the volume below 2,000 a day. To register at the other tier, add a new campaign.');
  expect(await errors.textContent()).not.toContain('CONFLICT_017');
  await expect(page.getByTestId('save')).toBeDisabled();
  await expect(page.getByTestId('changes')).toHaveText('Only these fields are sent: volume.');
  expect((await demo.mockRequests()).filter((entry) => entry.method === 'PATCH')).toHaveLength(0);
  // Back inside the tier, the correction can go.
  await page.getByLabel('Messages per day').fill('450');
  await expect(errors).toHaveCount(0);
  await expect(page.getByTestId('save')).toBeEnabled();

  // The same rule holds on the server for a request that does not come from this page.
  const refused = await page.request.patch(`/api/campaigns/${id}`, { data: { profileId: PROFILE.harbor, edited: { volume: '5000' } } });
  expect(refused.status()).toBe(422);
  const body = (await refused.json()) as { error: string; issues: { code: string; message: string }[] };
  expect(body.error).toBe('validation');
  expect(body.issues.map((issue) => issue.code)).toContain('tier_locked');

  // A sample message that is too short is shown on the field and keeps the button off.
  await demo.open(`/campaigns?profile=${PROFILE.harbor}&campaign=${id}`);
  await expect(page.getByTestId('sample-count')).toHaveText('1 of 5 samples used. Lists are replaced whole when you change them.');
  const sample = page.getByLabel('Sample message 1 of use case 1');
  await sample.fill('Ready.');
  await expect(page.getByText('The sample message has 6 characters and needs at least 20.')).toBeVisible();
  await expect(page.getByTestId('save')).toBeDisabled();
  await sample.fill('Harbor Bike Repair: your bike is fixed and waiting. Reply STOP to opt out.');
  await expect(page.getByText('The sample message has 6 characters')).toHaveCount(0);
  await expect(page.getByTestId('changes')).toHaveText('Only these fields are sent: use_cases.');
  await expect(page.getByTestId('save')).toBeEnabled();
  await page.getByRole('button', { name: 'Add a sample to use case 1' }).click();
  await expect(page.getByTestId('sample-count')).toContainText('2 of 5 samples used.');
  await page.getByRole('button', { name: 'Remove sample 2 of use case 1' }).click();
  await expect(page.getByTestId('sample-count')).toContainText('1 of 5 samples used.');
});

test('a declined, an inherited and a lapsed campaign cannot be edited, and each says why', async ({ page, demo }) => {
  await demo.open(`/campaigns?profile=${PROFILE.cedar}`);
  const declined = page.getByTestId('campaign');
  await expect(declined.getByTestId('campaign-status')).toHaveText('DECLINED');
  await expect(declined.getByRole('button', { name: 'Cannot be changed' })).toBeDisabled();
  await expect(declined).toContainText('The carriers declined it. Contact support to have it refiled after the correction.');
  await expect(page.getByTestId('reason')).toContainText('Sent says (CHANNEL_003):');
  await expect(page.getByTestId('editor')).toHaveCount(0);

  await demo.open(`/campaigns?profile=${PROFILE.lantern}`);
  const inherited = page.getByTestId('campaign');
  await expect(inherited).toContainText('the organization\u2019s');
  await expect(inherited).toContainText('This campaign is your organization\u2019s. Only the organization can change it.');
  await expect(inherited.getByRole('button', { name: 'Cannot be changed' })).toBeDisabled();

  await demo.open(`/campaigns?profile=${PROFILE.alder}`);
  await expect(page.getByTestId('campaign')).toContainText('It is out of service. Add a new campaign instead.');
  await expect(page.getByRole('button', { name: 'Cannot be changed' })).toBeDisabled();

  // A request that does not come from the page is refused as well: the mock answers 409 and the console puts it in words.
  const lantern = await page.request.get(`/api/market?profile=${PROFILE.lantern}`);
  const inheritedId = ((await lantern.json()) as { campaigns: { id: string }[] }).campaigns[0]?.id;
  const refused = await page.request.patch(`/api/campaigns/${inheritedId}`, { data: { profileId: PROFILE.lantern, edited: { description: 'A new description of this campaign that is long enough.' } } });
  expect(refused.status()).toBe(422);
  expect(((await refused.json()) as { issues: { code: string }[] }).issues.map((issue) => issue.code)).toContain('not_editable');
});

test('a campaign in review may be filed already, and the page says so', async ({ page, demo }) => {
  const id = await campaignId(page, 'juniper');
  await demo.open(`/campaigns?profile=${PROFILE.juniper}`);
  const card = page.getByTestId('campaign');
  await expect(card).toContainText('A campaign can change until it is filed with The Campaign Registry. If Sent already filed it, the change is refused with 409.');
  await card.getByRole('button', { name: 'Edit this campaign' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Edit the campaign' })).toBeFocused();
  const note = page.getByTestId('editor').locator('.notice.info');
  await expect(note).toHaveText('A campaign can change until it is filed with The Campaign Registry. If Sent already filed it, the change is refused with 409.');
  await expect(card).toHaveAttribute('data-selected', 'true');
  expect(id).toMatch(/^[0-9a-f-]{36}$/);

  // Once the review has moved on and the carriers approved it, the page no longer offers an edit.
  await demo.advance(PROFILE.juniper);
  await page.goto(`/campaigns?profile=${PROFILE.juniper}`);
  await expect(page.getByTestId('campaign').getByRole('button', { name: 'Cannot be changed' })).toBeDisabled();
  await expect(page.getByTestId('campaign')).toContainText('The carriers approved it, so it is filed.');
});
