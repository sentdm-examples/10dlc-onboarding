import assert from 'node:assert/strict';
import { after, beforeEach, describe, test } from 'node:test';
import type { RunningMock } from '../scripts/mock-sent';
import { SentApiError } from '../src/errors';
import { changedCampaignFields, fixCampaign, planCampaignFix, registerTenDlc, ValidationFailed } from '../src/onboard';
import { INHERIT_BODY } from '../src/requests';
import type { Campaign } from '../src/types';
import { sampleDraft } from '../src/wizard';
import { apiFor, control, key, profileByName, startTestMock } from './helpers';

const mock: RunningMock = await startTestMock();
after(() => mock.close());
beforeEach(() => control(mock, '/reset'));

const draft = () => structuredClone(sampleDraft());
const writes = () => mock.requests.filter((request) => request.method !== 'GET');
const live = () => apiFor(mock, { allowWrites: true, sandbox: false });

const FLOW = 'Customers opt in on the booking page of harbor-bike-repair.example.com by ticking an optional box that is unchecked by default. Consent is not a condition of purchase.';

async function campaignOf(name: string): Promise<{ profileId: string; campaign: Campaign; brandName: string | undefined }> {
  const api = apiFor(mock);
  const profile = await profileByName(api, name);
  const market = await api.getMarket('US', 'TEN_DLC', profile.id);
  const campaign = market?.compliance?.campaigns?.[0];
  assert.ok(campaign, `${name} has no campaign`);
  return { profileId: profile.id, campaign, brandName: market?.compliance?.brand?.business_name };
}

const base = (): Campaign => ({ id: 'c1', status: 'ACTION_NEEDED', inherit: false, ...draft().campaign, volume: '1500' });

describe('registerTenDlc', () => {
  test('opens the market for a profile that has not started, and the market goes into review', async () => {
    const api = live();
    const birch = await profileByName(api, 'Birch Law Office');
    const { brand, campaign } = draft();
    const done = await registerTenDlc(api, { brand, campaign, profileId: birch.id, idempotencyKey: 'register-birch-1' });
    assert.equal(done.market.status, 'PENDING_REVIEW');
    assert.equal(done.market.reason_code, 'CHANNEL_009');
    assert.deepEqual(done.issues, []);
    const sent = writes().at(-1);
    assert.equal(sent?.method, 'POST');
    assert.equal(sent?.path, '/v3/channels/sms');
    assert.equal(sent?.profileId, birch.id);
    assert.equal(sent?.idempotencyKey, 'register-birch-1');
    assert.equal(sent?.sandbox, false);
    assert.equal(sent?.status, 202);
    const market = await api.getMarket('US', 'TEN_DLC', birch.id);
    assert.equal(market?.compliance?.brand?.business_name, 'Juniper Home Services');
    assert.equal(market?.compliance?.campaigns?.[0]?.status, 'PENDING_REVIEW');
    assert.equal(market?.compliance?.campaigns?.[0]?.volume, '1500');
  });

  test('sends the body of the docs example: country, number_type and compliance', async () => {
    const api = live();
    const birch = await profileByName(api, 'Birch Law Office');
    const { brand, campaign } = draft();
    await registerTenDlc(api, { brand, campaign, profileId: birch.id, idempotencyKey: key() });
    const body = writes().at(-1)?.body as Record<string, unknown>;
    assert.deepEqual(Object.keys(body).sort(), ['compliance', 'country', 'number_type']);
    assert.equal(body.country, 'US');
    assert.equal(body.number_type, 'TEN_DLC');
    const compliance = body.compliance as { brand: Record<string, string>; campaign: Record<string, unknown> };
    assert.equal(compliance.brand.tax_id, '12-3456789');
    assert.equal(typeof compliance.campaign.volume, 'string');
  });

  test('with a sandbox client nothing is applied', async () => {
    const api = apiFor(mock, { allowWrites: true, sandbox: true });
    const birch = await profileByName(api, 'Birch Law Office');
    const { brand, campaign } = draft();
    const done = await registerTenDlc(api, { brand, campaign, profileId: birch.id, idempotencyKey: key() });
    assert.match(done.market.reason ?? '', /Simulated/);
    assert.equal(writes().at(-1)?.sandbox, true);
    assert.equal(await api.getMarket('US', 'TEN_DLC', birch.id), null);
  });

  test('a read only client refuses after validation and sends nothing', async () => {
    const api = apiFor(mock);
    const { brand, campaign } = draft();
    await assert.rejects(registerTenDlc(api, { brand, campaign, idempotencyKey: key() }), /read only/);
    assert.deepEqual(writes(), []);
  });

  test('ValidationFailed carries the issues and no request is sent', async () => {
    const api = live();
    const birch = await profileByName(api, 'Birch Law Office');
    const { brand, campaign } = draft();
    const before = mock.requests.length;
    const error = await registerTenDlc(api, { brand: { ...brand, contact_phone: '2125550142', legal_name: '' }, campaign: { ...campaign, volume: 'lots' }, profileId: birch.id, idempotencyKey: key() }).then(
      () => null,
      (caught: unknown) => caught,
    );
    assert.ok(error instanceof ValidationFailed);
    assert.equal(error.name, 'ValidationFailed');
    assert.match(error.message, /has 3 errors/);
    const paths = error.issues.filter((entry) => entry.severity === 'error').map((entry) => entry.path).sort();
    assert.deepEqual(paths, ['brand.contact_phone', 'brand.legal_name', 'campaign.volume']);
    assert.equal(mock.requests.length, before);
  });

  test('issues of the brand and the campaign are both in the error', async () => {
    const api = live();
    const { brand, campaign } = draft();
    const error = await registerTenDlc(api, { brand: { ...brand, city: '' }, campaign: { ...campaign, description: 'short' }, idempotencyKey: key() }).catch((caught: unknown) => caught);
    assert.ok(error instanceof ValidationFailed);
    const paths = error.issues.map((entry) => entry.path);
    assert.ok(paths.includes('brand.city') && paths.includes('campaign.description'));
  });

  test('warnings do not stop the registration and come back with the market', async () => {
    const api = live();
    const birch = await profileByName(api, 'Birch Law Office');
    const { brand, campaign } = draft();
    const done = await registerTenDlc(api, { brand, campaign: { ...campaign, opt_out_keywords: 'CANCEL' }, profileId: birch.id, idempotencyKey: key() });
    assert.equal(done.market.status, 'PENDING_REVIEW');
    assert.deepEqual(done.issues.map((entry) => entry.code), ['keyword_missing']);
  });

  test('the brand name of the brand is the context of the wording warnings', async () => {
    const api = live();
    const birch = await profileByName(api, 'Birch Law Office');
    const { brand, campaign } = draft();
    const done = await registerTenDlc(api, { brand: { ...brand, business_name: 'Cedar Pet Care' }, campaign, profileId: birch.id, idempotencyKey: key() });
    assert.ok(done.issues.some((entry) => entry.code === 'sample_elements' && /Cedar Pet Care/.test(entry.message)));
  });

  test('409 when the market exists: the organization already holds one', async () => {
    const { brand, campaign } = draft();
    const error = await registerTenDlc(live(), { brand, campaign, idempotencyKey: key() }).catch((caught: unknown) => caught);
    assert.ok(error instanceof SentApiError);
    assert.equal(error.status, 409);
    assert.equal(error.code, 'CONFLICT_025');
  });

  test('409 when a profile registers twice with two keys', async () => {
    const api = live();
    const birch = await profileByName(api, 'Birch Law Office');
    const { brand, campaign } = draft();
    await registerTenDlc(api, { brand, campaign, profileId: birch.id, idempotencyKey: key() });
    const error = await registerTenDlc(api, { brand, campaign, profileId: birch.id, idempotencyKey: key() }).catch((caught: unknown) => caught);
    assert.ok(error instanceof SentApiError);
    assert.equal(error.status, 409);
  });

  test('Sent refusing what the library let through is a SentApiError with the details', async () => {
    const api = live();
    const birch = await profileByName(api, 'Birch Law Office');
    const { brand, campaign } = draft();
    const error = await api.openMarket({ country: 'US', numberType: 'TEN_DLC', compliance: { brand: { ...brand, entity_type: 'CLUB' }, campaign }, profileId: birch.id, idempotencyKey: key() }).catch((caught: unknown) => caught);
    assert.ok(error instanceof SentApiError);
    assert.equal(error.status, 400);
    assert.ok(error.details && 'compliance.brand.entity_type' in error.details);
  });
});

describe('a market that runs on the organization registration', () => {
  test('the inherit body gives a live market with the number of the organization campaign, Lantern style', async () => {
    const api = live();
    const birch = await profileByName(api, 'Birch Law Office');
    const market = await api.openMarket({ country: INHERIT_BODY.country, numberType: INHERIT_BODY.number_type, compliance: INHERIT_BODY.compliance as unknown as Record<string, unknown>, profileId: birch.id, idempotencyKey: key() });
    assert.equal(market.status, 'ACTIVE');
    assert.equal(market.compliance?.brand?.inherit, true);
    assert.equal(market.compliance?.campaigns?.[0]?.inherit, true);
    assert.equal(market.numbers?.[0]?.status, 'ACTIVE');
    assert.deepEqual(writes().at(-1)?.body, { country: 'US', number_type: 'TEN_DLC', compliance: { brand: { inherit: true }, campaign: { inherit: true } } });
  });

  test('only a sender profile can inherit', async () => {
    const error = await live().openMarket({ country: 'US', numberType: 'TEN_DLC', compliance: INHERIT_BODY.compliance as unknown as Record<string, unknown>, idempotencyKey: key() }).catch((caught: unknown) => caught);
    assert.ok(error instanceof SentApiError);
    assert.equal(error.status, 400);
    assert.equal(error.code, 'VALIDATION_001');
  });

  test('the campaign can be inherited only with the brand', async () => {
    const api = live();
    const birch = await profileByName(api, 'Birch Law Office');
    const error = await api.openMarket({ country: 'US', numberType: 'TEN_DLC', compliance: { brand: draft().brand, campaign: { inherit: true } }, profileId: birch.id, idempotencyKey: key() }).catch((caught: unknown) => caught);
    assert.ok(error instanceof SentApiError);
    assert.ok(error.details && 'compliance.campaign' in error.details);
  });
});

describe('changedCampaignFields', () => {
  test('is empty when nothing differs', () => {
    assert.deepEqual(changedCampaignFields(base(), draft().campaign), {});
  });

  test('names only the fields that differ', () => {
    const changes = changedCampaignFields(base(), { description: 'Juniper Home Services sends reminders and updates to customers who booked a visit.', volume: '1500', help_keywords: 'HELP' });
    assert.deepEqual(changes, { description: 'Juniper Home Services sends reminders and updates to customers who booked a visit.' });
  });

  test('volume is compared as text, so 1500 and "1500" are the same', () => {
    assert.deepEqual(changedCampaignFields(base(), { volume: 1500 }), {});
    assert.deepEqual(changedCampaignFields(base(), { volume: 1600 }), { volume: '1600' });
  });

  test('values are trimmed before they are compared', () => {
    assert.deepEqual(changedCampaignFields(base(), { help_keywords: '  HELP  ' }), {});
  });

  test('empty values are not changes, so a field cannot be cleared by leaving it empty', () => {
    assert.deepEqual(changedCampaignFields(base(), { description: '', help_message: '   ' }), {});
  });

  test('a field the campaign does not hold yet is a change', () => {
    const { help_message: _help, ...without } = base();
    assert.deepEqual(changedCampaignFields(without, { help_message: 'Juniper Home Services: email help@juniper.example.com. Reply STOP to opt out.' }), { help_message: 'Juniper Home Services: email help@juniper.example.com. Reply STOP to opt out.' });
  });

  test('use_cases is sent whole when one sample changes', () => {
    const edited = draft().campaign.use_cases ?? [];
    const first = edited[0];
    assert.ok(first);
    first.sample_messages = ['Juniper Home Services: your visit moved to Friday morning. Reply STOP to opt out.'];
    const changes = changedCampaignFields(base(), { use_cases: edited });
    assert.deepEqual(Object.keys(changes), ['use_cases']);
    assert.equal((changes.use_cases as unknown[]).length, 2);
    assert.deepEqual(changes.use_cases, edited);
  });

  test('use_cases that are the same send nothing, even with extra keys on the existing ones', () => {
    const existing = base();
    existing.use_cases = (existing.use_cases ?? []).map((entry) => ({ ...entry, extra: true }) as typeof entry);
    assert.deepEqual(changedCampaignFields(existing, { use_cases: draft().campaign.use_cases }), {});
  });

  test('a changed order of use cases is a change', () => {
    const reversed = [...(draft().campaign.use_cases ?? [])].reverse();
    assert.deepEqual(Object.keys(changedCampaignFields(base(), { use_cases: reversed })), ['use_cases']);
  });

  test('an empty sample is dropped before the compare', () => {
    const edited = draft().campaign.use_cases ?? [];
    edited[0]?.sample_messages.push('   ');
    assert.deepEqual(changedCampaignFields(base(), { use_cases: edited }), {});
  });
});

describe('planCampaignFix', () => {
  test('lists the changes and no issue for a clean edit', () => {
    const plan = planCampaignFix(base(), { message_flow: `${draft().campaign.message_flow} It is shown before the person submits the form.` });
    assert.deepEqual(Object.keys(plan.changes), ['message_flow']);
    assert.deepEqual(plan.issues, []);
  });

  test('checks the campaign as it would be after the change', () => {
    const plan = planCampaignFix(base(), { description: 'Too short.' });
    assert.ok(plan.issues.some((entry) => entry.path === 'campaign.description' && entry.code === 'too_short'));
  });

  test('a tier move is an error for ACTION_NEEDED, with the lock named', () => {
    const plan = planCampaignFix(base(), { volume: '2500' });
    const found = plan.issues.find((entry) => entry.code === 'tier_locked');
    assert.ok(found);
    assert.equal(found.severity, 'error');
    assert.equal(found.path, 'campaign.volume');
    assert.match(found.message, /from low to standard volume/);
    assert.match(found.fix, /below 2,000/);
    assert.equal(found.source, 'error-catalog CONFLICT_017');
  });

  test('a tier move is a warning for PENDING_REVIEW', () => {
    const plan = planCampaignFix({ ...base(), status: 'PENDING_REVIEW' }, { volume: '2500' });
    const found = plan.issues.find((entry) => entry.code === 'tier_locked');
    assert.equal(found?.severity, 'warning');
    assert.equal(plan.issues.some((entry) => entry.severity === 'error'), false);
  });

  test('a move down from standard says to keep it at 2,000 or more', () => {
    const plan = planCampaignFix({ ...base(), volume: '5000' }, { volume: '1000' });
    assert.match(plan.issues.find((entry) => entry.code === 'tier_locked')?.fix ?? '', /at 2,000 or more/);
  });

  test('a change inside the tier is allowed', () => {
    assert.equal(planCampaignFix(base(), { volume: '1999' }).issues.some((entry) => entry.code === 'tier_locked'), false);
    assert.equal(planCampaignFix({ ...base(), volume: '2000' }, { volume: '99999' }).issues.some((entry) => entry.code === 'tier_locked'), false);
  });

  test('the edge of the tiers: 1999 to 2000 is a move', () => {
    const plan = planCampaignFix({ ...base(), volume: '1999' }, { volume: '2000' });
    assert.ok(plan.issues.some((entry) => entry.code === 'tier_locked'));
  });

  test('an unchanged volume is not a tier move', () => {
    assert.equal(planCampaignFix(base(), { volume: '1500', help_keywords: 'HELP,INFO' }).issues.some((entry) => entry.code === 'tier_locked'), false);
  });

  for (const status of ['DECLINED', 'INACTIVE', 'ACTIVE']) {
    test(`a ${status} campaign is not editable`, () => {
      const plan = planCampaignFix({ ...base(), status }, { description: 'Juniper Home Services sends reminders and updates to customers who booked a visit.' });
      const found = plan.issues.find((entry) => entry.code === 'not_editable');
      assert.equal(found?.severity, 'error');
      assert.equal(found?.path, 'campaign');
    });
  }

  test('an inherited campaign is not editable', () => {
    const plan = planCampaignFix({ ...base(), inherit: true }, { description: 'Juniper Home Services sends reminders and updates to customers who booked a visit.' });
    assert.match(plan.issues.find((entry) => entry.code === 'not_editable')?.message ?? '', /organization/);
  });

  test('PENDING_REVIEW and ACTION_NEEDED are not refused', () => {
    for (const status of ['PENDING_REVIEW', 'ACTION_NEEDED']) {
      assert.equal(planCampaignFix({ ...base(), status }, { help_keywords: 'HELP,INFO' }).issues.some((entry) => entry.code === 'not_editable'), false, status);
    }
  });

  test('the brand name is the context for the warnings', () => {
    const plan = planCampaignFix(base(), { help_keywords: 'HELP,INFO' }, { brandName: 'Cedar Pet Care' });
    assert.ok(plan.issues.some((entry) => entry.code === 'help_elements' && /Cedar Pet Care/.test(entry.message)));
  });
});

describe('fixCampaign on the mock', () => {
  test('sends only the changed field for Harbor Bike Repair, and the campaign goes back into review', async () => {
    const api = live();
    const { profileId, campaign, brandName } = await campaignOf('Harbor Bike Repair');
    assert.equal(campaign.status, 'ACTION_NEEDED');
    const done = await fixCampaign(api, campaign, { campaignId: campaign.id as string, profileId, edited: { message_flow: FLOW }, idempotencyKey: 'fix-harbor-1', brandName });
    assert.deepEqual(done.changes, { message_flow: FLOW });
    assert.equal(done.market.status, 'PENDING_REVIEW');
    assert.equal(done.market.reason_code, 'CHANNEL_009');
    const sent = writes().at(-1);
    assert.equal(sent?.method, 'PATCH');
    assert.equal(sent?.path, `/v3/channels/sms/US/TEN_DLC/campaigns/${campaign.id}`);
    assert.deepEqual(sent?.body, { message_flow: FLOW });
    assert.equal(sent?.profileId, profileId);
    assert.equal(sent?.idempotencyKey, 'fix-harbor-1');
    assert.equal(done.market.compliance?.campaigns?.[0]?.status, 'PENDING_REVIEW');
  });

  test('an edit form that repeats every field still sends only what changed', async () => {
    const api = live();
    const { profileId, campaign, brandName } = await campaignOf('Harbor Bike Repair');
    const { id: _id, status: _status, inherit: _inherit, ...fields } = campaign;
    const done = await fixCampaign(api, campaign, { campaignId: campaign.id as string, profileId, edited: { ...fields, message_flow: FLOW }, idempotencyKey: key(), brandName });
    assert.deepEqual(Object.keys(done.changes), ['message_flow']);
  });

  test('sandbox: the campaign stays ACTION_NEEDED', async () => {
    const api = apiFor(mock, { allowWrites: true, sandbox: true });
    const { profileId, campaign } = await campaignOf('Harbor Bike Repair');
    await fixCampaign(api, campaign, { campaignId: campaign.id as string, profileId, edited: { message_flow: FLOW }, idempotencyKey: key() });
    assert.equal((await campaignOf('Harbor Bike Repair')).campaign.status, 'ACTION_NEEDED');
  });

  test('nothing changed is refused before any request', async () => {
    const api = live();
    const { profileId, campaign } = await campaignOf('Harbor Bike Repair');
    const error = await fixCampaign(api, campaign, { campaignId: campaign.id as string, profileId, edited: { volume: campaign.volume }, idempotencyKey: key() }).catch((caught: unknown) => caught);
    assert.ok(error instanceof ValidationFailed);
    assert.deepEqual(error.issues.map((entry) => entry.code), ['no_change']);
    assert.deepEqual(writes(), []);
  });

  test('a tier move on an ACTION_NEEDED campaign is refused before any request', async () => {
    const api = live();
    const { profileId, campaign } = await campaignOf('Harbor Bike Repair');
    const error = await fixCampaign(api, campaign, { campaignId: campaign.id as string, profileId, edited: { volume: '2500' }, idempotencyKey: key() }).catch((caught: unknown) => caught);
    assert.ok(error instanceof ValidationFailed);
    assert.ok(error.issues.some((entry) => entry.code === 'tier_locked' && entry.severity === 'error'));
    assert.deepEqual(writes(), []);
  });

  test('a bad value is refused before any request', async () => {
    const api = live();
    const { profileId, campaign } = await campaignOf('Harbor Bike Repair');
    const error = await fixCampaign(api, campaign, { campaignId: campaign.id as string, profileId, edited: { privacy_policy_link: 'harbor.example.com/privacy' }, idempotencyKey: key() }).catch((caught: unknown) => caught);
    assert.ok(error instanceof ValidationFailed);
    assert.ok(error.issues.some((entry) => entry.path === 'campaign.privacy_policy_link' && entry.code === 'format'));
    assert.deepEqual(writes(), []);
  });

  test('a campaign in review is changed in place and stays in review', async () => {
    const api = live();
    const { profileId, campaign } = await campaignOf('Juniper Home Services');
    assert.equal(campaign.status, 'PENDING_REVIEW');
    const done = await fixCampaign(api, campaign, { campaignId: campaign.id as string, profileId, edited: { message_flow: FLOW.replace('harbor-bike-repair', 'juniper-home-services') }, idempotencyKey: key() });
    assert.equal(done.market.status, 'PENDING_REVIEW');
    assert.equal((await campaignOf('Juniper Home Services')).campaign.status, 'PENDING_REVIEW');
  });

  for (const [name, status] of [['Cedar Pet Care', 'DECLINED'], ['Alder Yoga Studio', 'INACTIVE'], ['Maple Street Dental', 'ACTIVE']] as const) {
    test(`${name}: a ${status} campaign is refused and nothing is sent`, async () => {
      const api = live();
      const { profileId, campaign } = await campaignOf(name);
      assert.equal(campaign.status, status);
      const error = await fixCampaign(api, campaign, { campaignId: campaign.id as string, profileId, edited: { description: `${name} sends reminders and updates to customers who asked for them in the shop.` }, idempotencyKey: key() }).catch((caught: unknown) => caught);
      assert.ok(error instanceof ValidationFailed);
      assert.ok(error.issues.some((entry) => entry.code === 'not_editable'));
      assert.deepEqual(writes(), []);
    });
  }

  test('Lantern Books: an inherited campaign is refused and nothing is sent', async () => {
    const api = live();
    const { profileId, campaign } = await campaignOf('Lantern Books');
    assert.equal(campaign.inherit, true);
    const error = await fixCampaign(api, campaign, { campaignId: campaign.id as string, profileId, edited: { description: 'Lantern Books sends reminders and updates to customers who asked for them.' }, idempotencyKey: key() }).catch((caught: unknown) => caught);
    assert.ok(error instanceof ValidationFailed);
    assert.match(error.issues.find((entry) => entry.code === 'not_editable')?.message ?? '', /organization/);
    assert.deepEqual(writes(), []);
  });

  test('Sent refusing a change the library allowed comes back as a SentApiError', async () => {
    const api = live();
    const { profileId, campaign } = await campaignOf('Cedar Pet Care');
    const error = await api.patchCampaign(campaign.id as string, { description: 'Cedar Pet Care sends reminders and updates to customers who asked for them.' }, { profileId, idempotencyKey: key() }).catch((caught: unknown) => caught);
    assert.ok(error instanceof SentApiError);
    assert.equal(error.code, 'RESOURCE_007');
  });
});
