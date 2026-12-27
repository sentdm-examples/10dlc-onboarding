import assert from 'node:assert/strict';
import { after, afterEach, beforeEach, describe, test } from 'node:test';
import { MOCK_API_KEY, type RunningMock, SCENARIOS, startMock } from '../scripts/mock-sent';
import { parseChannelEvent } from '../src/events';
import { stageOf } from '../src/lifecycle';
import { fixCampaign, registerTenDlc } from '../src/onboard';
import { INHERIT_BODY } from '../src/requests';
import { SentApiError } from '../src/errors';
import { verifyWebhook } from '../src/signature';
import type { Campaign, SenderProfile, SmsMarket } from '../src/types';
import { sampleDraft } from '../src/wizard';
import { advance, apiFor, control, key, makeSecret, profileByName, type Receiver, startReceiver, startTestMock } from './helpers';

const mock: RunningMock = await startTestMock();
after(() => mock.close());
beforeEach(() => control(mock, '/reset'));
afterEach(() => mock.setWebhook(null));

const draft = () => structuredClone(sampleDraft());
const live = () => apiFor(mock, { allowWrites: true, sandbox: false });
const FLOW = 'Customers opt in on the booking page of birch-law.example.com by ticking an optional box that is unchecked by default. Consent is not a condition of purchase.';

async function until(check: () => boolean, label: string, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`Timed out waiting for ${label}.`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

async function raw(method: string, path: string, options: { body?: unknown; apiKey?: string | null; profile?: string; idempotency?: string; text?: string } = {}) {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (options.apiKey !== null) headers['x-api-key'] = options.apiKey ?? MOCK_API_KEY;
  if (options.profile) headers['x-profile-id'] = options.profile;
  if (options.idempotency) headers['idempotency-key'] = options.idempotency;
  const answer = await fetch(`${mock.url}${path}`, { method, headers, body: options.text ?? (options.body === undefined ? undefined : JSON.stringify(options.body)) });
  const text = await answer.text();
  // biome-ignore lint/suspicious/noExplicitAny: the body of a JSON answer, read by key in the assertions
  return { status: answer.status, headers: answer.headers, json: JSON.parse(text) as Record<string, any> };
}

interface Birch {
  api: ReturnType<typeof live>;
  id: string;
  market(): Promise<SmsMarket | null>;
  campaign(): Promise<Campaign>;
  register(scenario: string): Promise<SmsMarket>;
  fix(edited: Record<string, string>): Promise<SmsMarket>;
}

// Birch Law Office is the profile that has not started: each lifecycle registers it fresh.
async function birch(): Promise<Birch> {
  const api = live();
  const profile = await profileByName(api, 'Birch Law Office');
  const self: Birch = {
    api,
    id: profile.id,
    market: () => api.getMarket('US', 'TEN_DLC', profile.id),
    async campaign() {
      const found = (await self.market())?.compliance?.campaigns?.[0];
      assert.ok(found);
      return found;
    },
    async register(scenario) {
      await control(mock, '/scenario', { profileId: profile.id, scenario });
      const { brand, campaign } = draft();
      return (await registerTenDlc(api, { brand, campaign, profileId: profile.id, idempotencyKey: key('register') })).market;
    },
    async fix(edited) {
      const existing = await self.campaign();
      return (await fixCampaign(api, existing, { campaignId: existing.id as string, profileId: profile.id, edited, idempotencyKey: key('fix') })).market;
    },
  };
  return self;
}

describe('the approved lifecycle', () => {
  test('review, then a number is acquired, then live with a number', async () => {
    const b = await birch();
    const filed = await b.register('approved');
    assert.equal(filed.status, 'PENDING_REVIEW');
    assert.equal(filed.reason_code, 'CHANNEL_009');
    assert.equal(stageOf(filed).stage, 'in_review');

    assert.deepEqual(await advance(mock, b.id), { changed: true, note: 'The carriers approved the campaign. Sent is acquiring a number.' });
    const approved = await b.market();
    assert.equal(approved?.status, 'PROVISIONING');
    assert.equal(approved?.reason_code, 'CHANNEL_010');
    assert.equal(stageOf(approved).stage, 'acquiring_number');
    assert.equal(approved?.numbers?.[0]?.sender_value, null);
    assert.equal(approved?.compliance?.campaigns?.[0]?.status, 'ACTIVE');
    assert.equal(approved?.compliance?.brand?.vetting?.status, 'ACTIVE');
    assert.equal(approved?.compliance?.brand?.vetting?.score, 78);

    assert.equal((await advance(mock, b.id)).changed, true);
    const active = await b.market();
    assert.equal(active?.status, 'ACTIVE');
    assert.equal(active?.reason_code, undefined);
    assert.equal(stageOf(active).canSend, true);
    assert.match(active?.numbers?.[0]?.sender_value ?? '', /^\+1212555\d{4}$/);
    assert.equal(active?.numbers?.[0]?.status, 'ACTIVE');
  });

  test('the script ends when the market is live', async () => {
    const b = await birch();
    await b.register('approved');
    await advance(mock, b.id);
    await advance(mock, b.id);
    assert.deepEqual(await advance(mock, b.id), { changed: false, note: 'The market is live. The script ends here.' });
  });

  test('a seeded market that was stepped has a vetting that is PENDING with no score', async () => {
    const api = apiFor(mock);
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    const market = await api.getMarket('US', 'TEN_DLC', harbor.id);
    assert.equal(market?.compliance?.brand?.vetting?.status, 'PENDING');
    assert.equal(market?.compliance?.brand?.vetting?.score, null);
  });
});

describe('the action-needed lifecycle', () => {
  test('sent back, corrected, sent back again for the same narrative, then approved with a new one', async () => {
    const b = await birch();
    await b.register('action-needed');

    assert.equal((await advance(mock, b.id)).changed, true);
    let market = await b.market();
    assert.equal(market?.status, 'ACTION_NEEDED');
    assert.equal(market?.reason_code, 'CHANNEL_002');
    assert.equal(stageOf(market).stage, 'needs_correction');
    assert.equal(market?.compliance?.campaigns?.[0]?.status, 'ACTION_NEEDED');
    assert.match(market?.reason ?? '', /consent narrative/);

    assert.deepEqual(await advance(mock, b.id), { changed: false, note: 'The market waits for a correction from you.' });

    const corrected = await b.fix({ description: 'Birch Law Office sends appointment reminders and document notices to clients who gave us their number.' });
    assert.equal(corrected.status, 'PENDING_REVIEW');
    assert.equal(corrected.compliance?.campaigns?.[0]?.status, 'PENDING_REVIEW');

    const again = await advance(mock, b.id);
    assert.equal(again.changed, true);
    assert.match(again.note, /did not change/);
    market = await b.market();
    assert.equal(market?.status, 'ACTION_NEEDED');
    assert.equal(market?.reason_code, 'CHANNEL_002');
    assert.match(market?.reason ?? '', /same as before/);

    const second = await b.fix({ message_flow: FLOW });
    assert.equal(second.status, 'PENDING_REVIEW');
    assert.equal((await advance(mock, b.id)).changed, true);
    market = await b.market();
    assert.equal(market?.status, 'PROVISIONING');
    assert.equal(market?.reason_code, 'CHANNEL_010');
    await advance(mock, b.id);
    market = await b.market();
    assert.equal(market?.status, 'ACTIVE');
    assert.match(market?.numbers?.[0]?.sender_value ?? '', /^\+1212555\d{4}$/);
  });

  test('a correction that reaches Sent in the sandbox leaves the campaign sent back', async () => {
    const b = await birch();
    await b.register('action-needed');
    await advance(mock, b.id);
    const sandbox = apiFor(mock, { allowWrites: true, sandbox: true });
    const existing = await b.campaign();
    await fixCampaign(sandbox, existing, { campaignId: existing.id as string, profileId: b.id, edited: { message_flow: FLOW }, idempotencyKey: key() });
    assert.equal((await b.market())?.status, 'ACTION_NEEDED');
  });

  test('the seeded Harbor Bike Repair waits for a correction, and the correction puts it back in review', async () => {
    const api = live();
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    const existing = (await api.getMarket('US', 'TEN_DLC', harbor.id))?.compliance?.campaigns?.[0] as Campaign;
    const done = await fixCampaign(api, existing, { campaignId: existing.id as string, profileId: harbor.id, edited: { message_flow: FLOW }, idempotencyKey: key() });
    assert.equal(done.market.status, 'PENDING_REVIEW');
    assert.equal((await advance(mock, harbor.id)).changed, true);
    assert.equal((await api.getMarket('US', 'TEN_DLC', harbor.id))?.status, 'PROVISIONING');
  });
});

describe('the declined lifecycle', () => {
  test('declined by the carriers, refused for a change, and the script ends', async () => {
    const b = await birch();
    await b.register('declined');
    assert.equal((await advance(mock, b.id)).changed, true);
    const market = await b.market();
    assert.equal(market?.status, 'ACTION_NEEDED');
    assert.equal(market?.reason_code, 'CHANNEL_003');
    assert.equal(stageOf(market).stage, 'rejected');
    assert.equal(market?.compliance?.campaigns?.[0]?.status, 'DECLINED');

    const campaign = await b.campaign();
    const error = await b.api.patchCampaign(campaign.id as string, { description: 'Birch Law Office sends reminders and notices to clients who gave us their number.' }, { profileId: b.id, idempotencyKey: key() }).catch((caught: unknown) => caught);
    assert.ok(error instanceof SentApiError);
    assert.equal(error.status, 409);
    assert.equal(error.code, 'RESOURCE_007');

    assert.deepEqual(await advance(mock, b.id), { changed: false, note: 'The campaign was declined. The script ends here.' });
  });

  test('the seeded Cedar Pet Care is declined and refuses a change', async () => {
    const api = live();
    const cedar = await profileByName(api, 'Cedar Pet Care');
    const market = await api.getMarket('US', 'TEN_DLC', cedar.id);
    assert.equal(market?.reason_code, 'CHANNEL_003');
    assert.equal((await advance(mock, cedar.id)).changed, false);
  });
});

describe('scenario and advance routes', () => {
  test('the scenarios are approved, action-needed and declined', () => {
    assert.deepEqual([...SCENARIOS], ['approved', 'action-needed', 'declined']);
  });

  test('an unknown scenario or profile is refused with 400', async () => {
    const b = await birch();
    const bad = await fetch(`${mock.url}/__mock/scenario`, { method: 'POST', body: JSON.stringify({ profileId: b.id, scenario: 'lucky' }) });
    assert.equal(bad.status, 400);
    const none = await fetch(`${mock.url}/__mock/scenario`, { method: 'POST', body: JSON.stringify({ profileId: '00000000-0000-4000-8000-000000000999', scenario: 'approved' }) });
    assert.equal(none.status, 400);
  });

  test('the scenario of a profile is kept', async () => {
    const b = await birch();
    assert.deepEqual(await control(mock, '/scenario', { profileId: b.id, scenario: 'declined' }), { ok: true, scenario: 'declined' });
    const state = mock.state() as { owners: { profileId: string; scenario: string }[] };
    assert.equal(state.owners.find((owner) => owner.profileId === b.id)?.scenario, 'declined');
  });

  test('advancing a profile with no market changes nothing', async () => {
    const b = await birch();
    assert.deepEqual(await advance(mock, b.id), { changed: false, note: 'This owner holds no US TEN_DLC market.' });
  });

  test('advancing a market that Sent is setting up changes nothing', async () => {
    const api = apiFor(mock);
    const fern = await profileByName(api, 'Fern Garden Supply');
    assert.deepEqual(await advance(mock, fern.id), { changed: false, note: 'Nothing to advance.' });
  });

  test('the seeded Juniper Home Services moves from review to approved on the first advance', async () => {
    const api = apiFor(mock);
    const juniper = await profileByName(api, 'Juniper Home Services');
    assert.equal((await api.getMarket('US', 'TEN_DLC', juniper.id))?.status, 'PENDING_REVIEW');
    await advance(mock, juniper.id);
    assert.equal((await api.getMarket('US', 'TEN_DLC', juniper.id))?.reason_code, 'CHANNEL_010');
  });

  test('the mock advances by itself when it is given a tick', async () => {
    const ticking = await startMock({ port: 0, tickMs: 20 });
    try {
      const api = apiFor(ticking);
      const juniper = await profileByName(api, 'Juniper Home Services');
      const end = Date.now() + 3000;
      let status: string | null | undefined;
      while (Date.now() < end && status !== 'ACTIVE') {
        status = (await api.getMarket('US', 'TEN_DLC', juniper.id))?.status;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.equal(status, 'ACTIVE');
    } finally {
      await ticking.close();
    }
  });
});

describe('signed webhook events', () => {
  let receiver: Receiver;
  const secret = makeSecret();
  beforeEach(async () => {
    receiver = await startReceiver();
    mock.setWebhook({ url: receiver.url, secret });
  });
  afterEach(() => receiver.close());

  const events = () => receiver.received.map((delivery) => (JSON.parse(delivery.body) as { event: string }).event);

  test('approved: submitted, approved, activated, in that order', async () => {
    const b = await birch();
    await b.register('approved');
    await until(() => receiver.received.length >= 1, 'submitted');
    await advance(mock, b.id);
    await until(() => receiver.received.length >= 2, 'approved');
    await advance(mock, b.id);
    await until(() => receiver.received.length >= 3, 'activated');
    assert.deepEqual(events(), ['channel.submitted', 'channel.approved', 'channel.activated']);
    const bodies = receiver.received.map((delivery) => parseChannelEvent(JSON.parse(delivery.body)));
    assert.deepEqual(bodies.map((event) => [event?.status, event?.reasonCode]), [['PENDING_REVIEW', 'CHANNEL_009'], ['PROVISIONING', 'CHANNEL_010'], ['ACTIVE', null]]);
    assert.match(bodies[2]?.senderValue ?? '', /^\+1212555\d{4}$/);
  });

  test('action-needed: changes_requested comes between two submitted, then approved and activated', async () => {
    const b = await birch();
    await b.register('action-needed');
    await advance(mock, b.id);
    await until(() => receiver.received.length >= 2, 'changes_requested');
    await b.fix({ message_flow: FLOW });
    await until(() => receiver.received.length >= 3, 'submitted again');
    await advance(mock, b.id);
    await advance(mock, b.id);
    await until(() => receiver.received.length >= 5, 'activated');
    assert.deepEqual(events(), ['channel.submitted', 'channel.changes_requested', 'channel.submitted', 'channel.approved', 'channel.activated']);
  });

  test('declined: submitted, then rejected', async () => {
    const b = await birch();
    await b.register('declined');
    await advance(mock, b.id);
    await until(() => receiver.received.length >= 2, 'rejected');
    assert.deepEqual(events(), ['channel.submitted', 'channel.rejected']);
    const rejected = parseChannelEvent(JSON.parse(receiver.received[1]?.body ?? '{}'));
    assert.equal(rejected?.status, 'ACTION_NEEDED');
    assert.equal(rejected?.reasonCode, 'CHANNEL_003');
  });

  test('each delivery has a signature that verifyWebhook accepts, over the exact bytes', async () => {
    const b = await birch();
    await b.register('approved');
    await advance(mock, b.id);
    await until(() => receiver.received.length >= 2, 'two events');
    for (const delivery of receiver.received) {
      const headers = new Headers();
      for (const [name, value] of Object.entries(delivery.headers)) if (typeof value === 'string') headers.set(name, value);
      const verified = verifyWebhook(Buffer.from(delivery.body), headers, [secret]);
      assert.equal(verified.ok, true);
      if (verified.ok) assert.equal(verified.headers.version, 2);
      assert.match(String(delivery.headers['webhook-signature']), /^v1,/);
      assert.equal(verifyWebhook(Buffer.from(`${delivery.body} `), headers, [secret]).ok, false);
      assert.equal(verifyWebhook(Buffer.from(delivery.body), headers, [makeSecret()]).ok, false);
    }
  });

  test('every delivery has its own webhook id and a current timestamp', async () => {
    const b = await birch();
    await b.register('approved');
    await advance(mock, b.id);
    await until(() => receiver.received.length >= 2, 'two events');
    const ids = receiver.received.map((delivery) => delivery.headers['webhook-id']);
    assert.equal(new Set(ids).size, 2);
    assert.ok(ids.every((id) => /^msg_/.test(String(id))));
    const age = Math.abs(Date.now() / 1000 - Number(receiver.received[0]?.headers['webhook-timestamp']));
    assert.ok(age < 60);
  });

  test('the body is a channel event of the account and the market', async () => {
    const b = await birch();
    await b.register('approved');
    await until(() => receiver.received.length >= 1, 'submitted');
    // biome-ignore lint/suspicious/noExplicitAny: the body of a JSON delivery, read by key in the assertions
    const body = JSON.parse(receiver.received[0]?.body ?? '{}') as Record<string, any>;
    assert.equal(body.field, 'channel');
    assert.match(body.request_id, /^req_/);
    assert.equal(body.payload.channel, 'sms');
    assert.equal(body.payload.country, 'US');
    assert.equal(body.payload.number_type, 'TEN_DLC');
    assert.equal(body.payload.account_id, b.id);
    assert.equal(body.payload.compliance.brand.business_name, 'Juniper Home Services');
  });

  test('registering on the organization registration gives channel.activated at once', async () => {
    const b = await birch();
    await b.api.openMarket({ country: 'US', numberType: 'TEN_DLC', compliance: INHERIT_BODY.compliance as unknown as Record<string, unknown>, profileId: b.id, idempotencyKey: key() });
    await until(() => receiver.received.length >= 1, 'activated');
    assert.deepEqual(events(), ['channel.activated']);
  });

  test('a sandbox write sends no event', async () => {
    const b = await birch();
    const sandbox = apiFor(mock, { allowWrites: true, sandbox: true });
    const { brand, campaign } = draft();
    await registerTenDlc(sandbox, { brand, campaign, profileId: b.id, idempotencyKey: key() });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.deepEqual(receiver.received, []);
  });

  test('without a target nothing is sent, and the target can be set through the control route', async () => {
    mock.setWebhook(null);
    const b = await birch();
    await b.register('approved');
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(receiver.received.length, 0);
    await control(mock, '/webhook', { url: receiver.url, secret });
    await advance(mock, b.id);
    await until(() => receiver.received.length >= 1, 'approved');
    assert.deepEqual(events(), ['channel.approved']);
    assert.deepEqual((mock.state() as { webhook: unknown }).webhook, { url: receiver.url });
    await control(mock, '/webhook', {});
    assert.equal((mock.state() as { webhook: unknown }).webhook, null);
  });

  test('a receiver that is gone does not break the mock', async () => {
    await receiver.close();
    const b = await birch();
    await b.register('approved');
    assert.equal((await advance(mock, b.id)).changed, true);
    receiver = await startReceiver();
  });
});

describe('authentication', () => {
  test('a wrong key is 401 AUTH_002', async () => {
    const answer = await raw('GET', '/v3/me', { apiKey: 'wrong' });
    assert.equal(answer.status, 401);
    assert.equal(answer.json.success, false);
    assert.equal(answer.json.error.code, 'AUTH_002');
    assert.equal(answer.json.data, null);
    assert.match(answer.headers.get('x-request-id') ?? '', /^req_/);
  });

  test('a missing key is 401 too', async () => {
    assert.equal((await raw('GET', '/v3/channels', { apiKey: null })).status, 401);
  });

  test('a bearer token with the key is accepted', async () => {
    const answer = await fetch(`${mock.url}/v3/me`, { headers: { authorization: `Bearer ${MOCK_API_KEY}` } });
    assert.equal(answer.status, 200);
  });

  test('the key of the mock option is the one that counts', async () => {
    const other = await startMock({ port: 0, apiKey: 'another_key_for_a_test' });
    try {
      const answer = await fetch(`${other.url}/v3/me`, { headers: { 'x-api-key': MOCK_API_KEY } });
      assert.equal(answer.status, 401);
      assert.equal((await fetch(`${other.url}/v3/me`, { headers: { 'x-api-key': 'another_key_for_a_test' } })).status, 200);
    } finally {
      await other.close();
    }
  });

  test('the control routes need no key', async () => {
    const state = await fetch(`${mock.url}/__mock/state`);
    assert.equal(state.status, 200);
  });

  test('an unknown profile header is 404', async () => {
    const answer = await raw('GET', '/v3/channels', { profile: '00000000-0000-4000-8000-000000000999' });
    assert.equal(answer.status, 404);
    assert.equal(answer.json.error.code, 'RESOURCE_004');
  });

  test('the envelope of a success', async () => {
    const answer = await raw('GET', '/v3/me');
    assert.equal(answer.json.success, true);
    assert.equal(answer.json.error, null);
    assert.equal(answer.json.meta.version, 'v3');
    assert.equal(answer.headers.get('x-api-version'), 'v3');
  });
});

describe('what a list read says', () => {
  test('the list of profiles says the requirements were not checked, the single read does not', async () => {
    const list = await raw('GET', '/v3/sender-profiles?page_size=100');
    const profiles = list.json.data.sender_profiles as SenderProfile[];
    const harbor = profiles.find((profile) => profile.name === 'Harbor Bike Repair') as SenderProfile;
    const listed = harbor.channels?.sms?.[0];
    assert.match(listed?.reason ?? '', /Compliance requirements have not been checked\. Read GET \/v3\/channels\/sms\/US\/TEN_DLC/);
    assert.equal(listed?.compliance, undefined);
    const single = await raw('GET', '/v3/channels/sms/US/TEN_DLC', { profile: harbor.id });
    assert.doesNotMatch(single.json.data.reason, /have not been checked/);
    assert.ok(single.json.data.compliance.campaigns.length > 0);
  });

  test('an ACTIVE market is listed whole', async () => {
    const list = await raw('GET', '/v3/sender-profiles?page_size=100');
    const maple = (list.json.data.sender_profiles as SenderProfile[]).find((profile) => profile.name === 'Maple Street Dental');
    assert.equal(maple?.channels?.sms?.[0]?.status, 'ACTIVE');
    assert.ok(maple?.channels?.sms?.[0]?.compliance);
    assert.equal(maple?.channels?.sms?.[0]?.reason, undefined);
  });

  test('the market of the organization is never marked unchecked', async () => {
    const channels = await raw('GET', '/v3/channels');
    assert.ok(!JSON.stringify(channels.json.data).includes('have not been checked'));
  });

  test('a list of markets is the same list as in the channels read', async () => {
    const list = await raw('GET', '/v3/channels/sms');
    assert.equal(list.json.data.length, 2);
  });

  test('profiles are listed newest first with pagination', async () => {
    const first = await raw('GET', '/v3/sender-profiles?page=1&page_size=2');
    assert.deepEqual(first.json.data.pagination, { page: 1, page_size: 2, total_count: 8, total_pages: 4, has_more: true, cursors: null });
    assert.equal(first.json.data.sender_profiles[0].name, 'Fern Garden Supply');
  });
});

describe('error codes of the docs', () => {
  test('CONFLICT_017: a filed campaign cannot move between low and standard volume', async () => {
    const api = live();
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    const campaign = (await api.getMarket('US', 'TEN_DLC', harbor.id))?.compliance?.campaigns?.[0] as Campaign;
    const answer = await raw('PATCH', `/v3/channels/sms/US/TEN_DLC/campaigns/${campaign.id}`, { profile: harbor.id, body: { volume: '2500' } });
    assert.equal(answer.status, 409);
    assert.equal(answer.json.error.code, 'CONFLICT_017');
    const inside = await raw('PATCH', `/v3/channels/sms/US/TEN_DLC/campaigns/${campaign.id}`, { profile: harbor.id, body: { volume: '900', sandbox: true } });
    assert.equal(inside.status, 200);
    assert.equal(inside.headers.get('x-sandbox'), 'true');
  });

  test('CONFLICT_020: an inactive campaign cannot be changed', async () => {
    const api = live();
    const alder = await profileByName(api, 'Alder Yoga Studio');
    const campaign = (await api.getMarket('US', 'TEN_DLC', alder.id))?.compliance?.campaigns?.[0] as Campaign;
    const answer = await raw('PATCH', `/v3/channels/sms/US/TEN_DLC/campaigns/${campaign.id}`, { profile: alder.id, body: { description: 'Alder Yoga Studio sends class reminders to members who asked for them at sign up.' } });
    assert.equal(answer.status, 409);
    assert.equal(answer.json.error.code, 'CONFLICT_020');
  });

  test('RESOURCE_010: an unknown campaign id is 404', async () => {
    const answer = await raw('PATCH', '/v3/channels/sms/US/TEN_DLC/campaigns/00000000-0000-4000-8000-000000000999', { body: { description: 'x' } });
    assert.equal(answer.status, 404);
    assert.equal(answer.json.error.code, 'RESOURCE_010');
  });

  test('RESOURCE_007: the campaign of the organization is its to change', async () => {
    const api = live();
    const lantern = await profileByName(api, 'Lantern Books');
    const inherited = (await api.getMarket('US', 'TEN_DLC', lantern.id))?.compliance?.campaigns?.[0] as Campaign;
    const answer = await raw('PATCH', `/v3/channels/sms/US/TEN_DLC/campaigns/${inherited.id}`, { profile: lantern.id, body: { description: 'x' } });
    assert.equal(answer.status, 409);
    assert.equal(answer.json.error.code, 'RESOURCE_007');
  });

  test('400: inherit true on a campaign patch', async () => {
    const api = live();
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    const campaign = (await api.getMarket('US', 'TEN_DLC', harbor.id))?.compliance?.campaigns?.[0] as Campaign;
    const answer = await raw('PATCH', `/v3/channels/sms/US/TEN_DLC/campaigns/${campaign.id}`, { profile: harbor.id, body: { inherit: true } });
    assert.equal(answer.status, 400);
    assert.equal(answer.json.error.code, 'VALIDATION_001');
    assert.ok(answer.json.error.details.inherit);
  });

  test('400: compliance.campaign on the market patch', async () => {
    const answer = await raw('PATCH', '/v3/channels/sms/US/TEN_DLC', { body: { compliance: { campaign: { description: 'x' } } } });
    assert.equal(answer.status, 400);
    assert.deepEqual(Object.keys(answer.json.error.details), ['compliance.campaign']);
  });

  test('400: a field the campaign patch rejects is keyed by its name', async () => {
    const api = live();
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    const campaign = (await api.getMarket('US', 'TEN_DLC', harbor.id))?.compliance?.campaigns?.[0] as Campaign;
    const answer = await raw('PATCH', `/v3/channels/sms/US/TEN_DLC/campaigns/${campaign.id}`, { profile: harbor.id, body: { privacy_policy_link: 'nope' } });
    assert.equal(answer.status, 400);
    assert.deepEqual(Object.keys(answer.json.error.details), ['privacy_policy_link']);
  });

  test('400: a body that is not JSON', async () => {
    const answer = await raw('POST', '/v3/channels/sms', { text: '{not json' });
    assert.equal(answer.status, 400);
    assert.equal(answer.json.error.code, 'VALIDATION_001');
  });

  test('400: a market the mock does not open', async () => {
    const answer = await raw('POST', '/v3/channels/sms', { body: { country: 'GB', number_type: 'ALPHANUMERIC', compliance: { brand: {} } } });
    assert.equal(answer.status, 400);
    assert.equal(answer.json.error.code, 'BUSINESS_015');
  });

  test('400: a brand is required to open the market', async () => {
    const answer = await raw('POST', '/v3/channels/sms', { body: { country: 'US', number_type: 'TEN_DLC', compliance: {} } });
    assert.equal(answer.status, 400);
    assert.ok(answer.json.error.details['compliance.brand']);
  });

  test('409: the filed identity is changed only when the registration was sent back', async () => {
    const maple = await profileByName(apiFor(mock), 'Maple Street Dental');
    const answer = await raw('PATCH', '/v3/channels/sms/US/TEN_DLC', { profile: maple.id, body: { compliance: { brand: { city: 'Salem' } } } });
    assert.equal(answer.status, 409);
    assert.equal(answer.json.error.code, 'CONFLICT_025');
  });

  test('a brand correction for a market that was sent back is applied', async () => {
    const api = live();
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    await api.patchBrand('US', 'TEN_DLC', { city: 'Salem' }, { profileId: harbor.id, idempotencyKey: key() });
    assert.equal((await api.getMarket('US', 'TEN_DLC', harbor.id))?.compliance?.brand?.city, 'Salem');
  });

  test('a brand correction is validated against the catalog', async () => {
    const api = live();
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    const answer = await raw('PATCH', '/v3/channels/sms/US/TEN_DLC', { profile: harbor.id, body: { compliance: { brand: { contact_phone: '2125550100' } } } });
    assert.equal(answer.status, 400);
    assert.ok(answer.json.error.details['compliance.brand.contact_phone']);
  });

  test('a campaign of a profile with no market is 404', async () => {
    const b = await birch();
    const answer = await raw('POST', '/v3/channels/sms/US/TEN_DLC/campaigns', { profile: b.id, body: draft().campaign });
    assert.equal(answer.status, 404);
  });

  test('a campaign cannot be added to a market whose identity is not registered', async () => {
    const fern = await profileByName(apiFor(mock), 'Fern Garden Supply');
    const answer = await raw('POST', '/v3/channels/sms/US/TEN_DLC/campaigns', { profile: fern.id, body: draft().campaign });
    assert.equal(answer.status, 400);
  });

  test('a campaign can be added to a market with a registered identity', async () => {
    const api = live();
    const maple = await profileByName(api, 'Maple Street Dental');
    await api.addCampaign(draft().campaign as Record<string, unknown>, { profileId: maple.id, idempotencyKey: key() });
    const campaigns = (await api.getMarket('US', 'TEN_DLC', maple.id))?.compliance?.campaigns ?? [];
    assert.equal(campaigns.length, 2);
    assert.equal(campaigns[1]?.status, 'PENDING_REVIEW');
  });

  test('a route the mock does not have is 404 with a message that says so', async () => {
    const answer = await raw('GET', '/v3/nothing/here');
    assert.equal(answer.status, 404);
    assert.match(answer.json.error.message, /does not implement GET \/v3\/nothing\/here/);
  });

  test('an unknown control route is 404', async () => {
    assert.equal((await fetch(`${mock.url}/__mock/nothing`, { method: 'POST' })).status, 404);
  });

  test('a sender profile needs a name and a short name', async () => {
    const answer = await raw('POST', '/v3/sender-profiles', { body: { name: '', short_name: '1' } });
    assert.equal(answer.status, 400);
    assert.deepEqual(Object.keys(answer.json.error.details).sort(), ['name', 'short_name']);
  });
});

describe('sandbox registration', () => {
  test('changes nothing and does not touch the log of the state', async () => {
    const sandbox = apiFor(mock, { allowWrites: true, sandbox: true });
    const b = await birch();
    const before = JSON.stringify(mock.state());
    const { brand, campaign } = draft();
    const done = await registerTenDlc(sandbox, { brand, campaign, profileId: b.id, idempotencyKey: key() });
    assert.equal(done.market.status, 'PROVISIONING');
    assert.equal(JSON.stringify(mock.state()).replace(/"requests":\d+/, ''), before.replace(/"requests":\d+/, ''));
    assert.equal(await b.market(), null);
  });

  test('is validated like a real one', async () => {
    const answer = await raw('POST', '/v3/channels/sms', { profile: (await birch()).id, body: { sandbox: true, country: 'US', number_type: 'TEN_DLC', compliance: { brand: { legal_name: '' } } } });
    assert.equal(answer.status, 400);
  });

  test('a sandbox answer is marked with a header', async () => {
    const b = await birch();
    const { brand, campaign } = draft();
    const answer = await raw('POST', '/v3/channels/sms', { profile: b.id, body: { sandbox: true, country: 'US', number_type: 'TEN_DLC', compliance: { brand, campaign } } });
    assert.equal(answer.status, 202);
    assert.equal(answer.headers.get('x-sandbox'), 'true');
  });
});

describe('idempotency on the mock', () => {
  test('a repeated request is marked as replayed', async () => {
    const api = live();
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    const campaign = (await api.getMarket('US', 'TEN_DLC', harbor.id))?.compliance?.campaigns?.[0] as Campaign;
    const send = () => raw('PATCH', `/v3/channels/sms/US/TEN_DLC/campaigns/${campaign.id}`, { profile: harbor.id, idempotency: 'replay-key-1', body: { message_flow: FLOW } });
    const first = await send();
    const second = await send();
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('idempotent-replayed'), null);
    assert.equal(second.headers.get('idempotent-replayed'), 'true');
    assert.deepEqual(second.json, first.json);
  });

  test('the same key with another body is 422 CONFLICT_005', async () => {
    const api = live();
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    const campaign = (await api.getMarket('US', 'TEN_DLC', harbor.id))?.compliance?.campaigns?.[0] as Campaign;
    const send = (flow: string) => raw('PATCH', `/v3/channels/sms/US/TEN_DLC/campaigns/${campaign.id}`, { profile: harbor.id, idempotency: 'replay-key-2', body: { message_flow: flow } });
    await send(FLOW);
    const second = await send(`${FLOW} We keep a record of each answer.`);
    assert.equal(second.status, 422);
    assert.equal(second.json.error.code, 'CONFLICT_005');
  });

  test('a failed request is not stored, so the key can be used again', async () => {
    const send = (body: unknown) => raw('PATCH', '/v3/channels/sms/US/TEN_DLC', { idempotency: 'replay-key-3', body });
    assert.equal((await send({ compliance: { campaign: {} } })).status, 400);
    assert.equal((await send({ compliance: { campaign: { x: 1 } } })).status, 400);
  });
});

describe('/__mock/reset and /__mock/state', () => {
  test('reset puts the seeded state back, empties the log and forgets idempotency keys', async () => {
    const b = await birch();
    await b.register('approved');
    await advance(mock, b.id);
    assert.ok(mock.requests.length > 0);
    assert.deepEqual(await control(mock, '/reset'), { ok: true });
    assert.equal(mock.requests.length, 0);
    assert.equal(await (await birch()).market(), null);
    const api = apiFor(mock);
    assert.equal((await api.getMarket('US', 'TEN_DLC', (await profileByName(api, 'Juniper Home Services')).id))?.status, 'PENDING_REVIEW');
  });

  test('state lists the organization and eight profiles with their statuses', async () => {
    const state = mock.state() as { owners: { name: string; profileId: string | null; status: string | null; reasonCode: string | null }[]; webhook: unknown };
    assert.equal(state.owners.length, 9);
    assert.equal(state.owners[0]?.profileId, null);
    const by = Object.fromEntries(state.owners.map((owner) => [owner.name, `${owner.status}/${owner.reasonCode}`]));
    assert.deepEqual(by, {
      'Northwind Messaging': 'ACTIVE/null',
      'Maple Street Dental': 'ACTIVE/null',
      'Juniper Home Services': 'PENDING_REVIEW/CHANNEL_009',
      'Harbor Bike Repair': 'ACTION_NEEDED/CHANNEL_002',
      'Cedar Pet Care': 'ACTION_NEEDED/CHANNEL_003',
      'Alder Yoga Studio': 'INACTIVE/CHANNEL_008',
      'Lantern Books': 'ACTIVE/null',
      'Birch Law Office': 'null/null',
      'Fern Garden Supply': 'PROVISIONING/CHANNEL_011',
    });
  });

  test('state is served over HTTP too, and control calls are not in the request log', async () => {
    const answer = await fetch(`${mock.url}/__mock/state`);
    assert.equal(((await answer.json()) as { owners: unknown[] }).owners.length, 9);
    await advance(mock, null);
    assert.equal(mock.requests.length, 0);
  });

  test('the log holds method, path, profile, sandbox flag, key, body and status', async () => {
    await raw('GET', '/v3/me');
    await raw('PATCH', '/v3/channels/sms/US/TEN_DLC', { idempotency: 'log-key', body: { sandbox: true, compliance: { campaign: {} } } });
    assert.deepEqual(mock.requests[0], { method: 'GET', path: '/v3/me', profileId: null, sandbox: false, idempotencyKey: null, body: {}, status: 200 });
    assert.deepEqual(mock.requests[1], { method: 'PATCH', path: '/v3/channels/sms/US/TEN_DLC', profileId: null, sandbox: true, idempotencyKey: 'log-key', body: { sandbox: true, compliance: { campaign: {} } }, status: 400 });
  });
});
