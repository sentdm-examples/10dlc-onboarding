import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, beforeEach, describe, test } from 'node:test';
import type { RunningMock } from '../scripts/mock-sent';
import { SentApiError, WritesDisabledError } from '../src/errors';
import { buildOpenMarketBody } from '../src/requests';
import { createRegistrationApi, toSentApiError } from '../src/sent-client';
import { tenDlcSpec } from '../src/catalog';
import { sampleDraft } from '../src/wizard';
import { apiFor, control, key, MOCK_API_KEY, profileByName, startTestMock } from './helpers';

const mock: RunningMock = await startTestMock();
after(() => mock.close());
beforeEach(() => control(mock, '/reset'));

const body = () => buildOpenMarketBody(structuredClone(sampleDraft()));
const open = (profileId: string, idempotencyKey = key('open')) => ({ country: 'US', numberType: 'TEN_DLC', compliance: body().compliance as Record<string, unknown>, profileId, idempotencyKey });
const writes = () => mock.requests.filter((request) => request.method !== 'GET');

const failure = async (run: () => Promise<unknown>): Promise<SentApiError> => {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof SentApiError, `expected a SentApiError, got ${String(error)}`);
    return error;
  }
  throw new Error('The call did not fail.');
};

describe('reads with a read only client', () => {
  const api = apiFor(mock);

  test('it says it is read only and in sandbox', () => {
    assert.equal(api.writesAllowed, false);
    assert.equal(api.sandbox, true);
  });

  test('me', async () => {
    assert.deepEqual(await api.me(), { id: '5c8e1a70-0d3b-4f6a-9a21-7d2f4b6c8e10', name: 'Northwind Messaging' });
  });

  test('getChannels lists the organization markets', async () => {
    const channels = await api.getChannels();
    assert.deepEqual((channels.sms ?? []).map((market) => `${market.country}:${market.number_type}`), ['US:TEN_DLC', 'GB:ALPHANUMERIC']);
  });

  test('getComplianceCatalog parses the catalog into a spec', async () => {
    const catalog = await api.getComplianceCatalog('US');
    assert.equal(catalog.country, 'US');
    assert.ok(tenDlcSpec(catalog));
    const gb = await api.getComplianceCatalog('gb');
    assert.equal(gb.numberTypes[0]?.type, 'ALPHANUMERIC');
    assert.deepEqual((await api.getComplianceCatalog('FR')).numberTypes, []);
  });

  test('getMarket reads the organization market, and the 10DLC synonym works', async () => {
    assert.equal((await api.getMarket('US', 'TEN_DLC'))?.status, 'ACTIVE');
    assert.equal((await api.getMarket('US', '10DLC'))?.status, 'ACTIVE');
    assert.equal((await api.getMarket('GB', 'ALPHANUMERIC'))?.numbers?.[0]?.sender_value, 'NORTHWIND');
  });

  test('a market the account does not hold is null, not an error', async () => {
    assert.equal(await api.getMarket('FR', 'LONG_CODE'), null);
    const birch = await profileByName(api, 'Birch Law Office');
    assert.equal(await api.getMarket('US', 'TEN_DLC', birch.id), null);
  });

  test('getMarket sends the profile header and reads that profile', async () => {
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    const market = await api.getMarket('US', 'TEN_DLC', harbor.id);
    assert.equal(market?.status, 'ACTION_NEEDED');
    assert.equal(market?.reason_code, 'CHANNEL_002');
    assert.equal(mock.requests.at(-1)?.profileId, harbor.id);
  });

  test('listCampaigns reads the campaigns of the market, and gives an empty list when there is no market', async () => {
    assert.equal((await api.listCampaigns()).length, 1);
    const birch = await profileByName(api, 'Birch Law Office');
    assert.deepEqual(await api.listCampaigns(birch.id), []);
  });

  test('listSenderProfiles pages', async () => {
    const first = await api.listSenderProfiles(1, 3);
    assert.equal(first.profiles.length, 3);
    assert.equal(first.pagination.total_count, 8);
    assert.equal(first.pagination.has_more, true);
    const last = await api.listSenderProfiles(3, 3);
    assert.equal(last.profiles.length, 2);
    assert.equal(last.pagination.has_more, false);
  });

  test('getSenderProfile reads one profile, and null for an unknown one', async () => {
    const maple = await profileByName(api, 'Maple Street Dental');
    assert.equal((await api.getSenderProfile(maple.id))?.name, 'Maple Street Dental');
    assert.equal(await api.getSenderProfile('00000000-0000-4000-8000-000000000999'), null);
  });

  test('every read was a GET', async () => {
    await api.me();
    await api.listSenderProfiles(1, 100);
    assert.ok(mock.requests.length > 0);
    assert.ok(mock.requests.every((request) => request.method === 'GET'));
  });
});

describe('a read only client never writes', () => {
  const api = apiFor(mock);
  const calls: [string, () => Promise<unknown>][] = [
    ['openMarket', () => api.openMarket(open('x'))],
    ['addCampaign', () => api.addCampaign({ description: 'x' }, { idempotencyKey: 'k' })],
    ['patchCampaign', () => api.patchCampaign('c1', { description: 'x' }, { idempotencyKey: 'k' })],
    ['patchBrand', () => api.patchBrand('US', 'TEN_DLC', { city: 'Salem' }, { idempotencyKey: 'k' })],
    ['createSenderProfile', () => api.createSenderProfile({ name: 'Cedar Pet Care', shortName: 'CEDAR', idempotencyKey: 'k' })],
  ];

  for (const [name, run] of calls) {
    test(`${name} throws WritesDisabledError before any request leaves`, async () => {
      const before = mock.requests.length;
      await assert.rejects(run, (error: unknown) => {
        assert.ok(error instanceof WritesDisabledError);
        assert.equal(error.name, 'WritesDisabledError');
        assert.match(error.message, /read only/);
        assert.ok(error.operation.length > 3);
        return true;
      });
      assert.equal(mock.requests.length, before);
    });
  }

  test('the five operations have five different names', async () => {
    const names = await Promise.all(calls.map(([, run]) => run().then(() => '', (error: WritesDisabledError) => error.operation)));
    assert.equal(new Set(names).size, 5);
  });

  test('the mock log holds no write after all of them', () => {
    assert.deepEqual(writes(), []);
  });

  test('a client is read only unless allowWrites is true', () => {
    for (const options of [{}, { allowWrites: false }]) {
      assert.equal(createRegistrationApi({ apiKey: MOCK_API_KEY, baseUrl: mock.url, ...options }).writesAllowed, false);
    }
    assert.equal(apiFor(mock, { allowWrites: true }).writesAllowed, true);
  });
});

describe('writes with allowWrites', () => {
  test('sandbox defaults to true', () => {
    assert.equal(createRegistrationApi({ apiKey: MOCK_API_KEY, baseUrl: mock.url, allowWrites: true }).sandbox, true);
  });

  test('with sandbox true the request carries sandbox true and applies nothing', async () => {
    const api = apiFor(mock, { allowWrites: true, sandbox: true });
    const birch = await profileByName(api, 'Birch Law Office');
    const answer = await api.openMarket(open(birch.id, 'sandbox-open-1'));
    assert.equal(answer.status, 'PROVISIONING');
    assert.match(answer.reason ?? '', /Simulated/);
    const sent = writes().at(-1);
    assert.equal(sent?.method, 'POST');
    assert.equal(sent?.path, '/v3/channels/sms');
    assert.equal(sent?.sandbox, true);
    assert.equal(sent?.profileId, birch.id);
    assert.equal(sent?.idempotencyKey, 'sandbox-open-1');
    assert.equal(sent?.status, 202);
    assert.equal(await api.getMarket('US', 'TEN_DLC', birch.id), null);
  });

  test('a sandbox campaign change leaves the campaign as it was', async () => {
    const api = apiFor(mock, { allowWrites: true, sandbox: true });
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    const before = await api.getMarket('US', 'TEN_DLC', harbor.id);
    const id = before?.compliance?.campaigns?.[0]?.id as string;
    const answer = await api.patchCampaign(id, { description: 'Harbor Bike Repair sends pickup notices to customers who left a bike with us.' }, { profileId: harbor.id, idempotencyKey: key() });
    assert.equal(answer.status, 'ACTION_NEEDED');
    assert.equal(writes().at(-1)?.sandbox, true);
    assert.equal(writes().at(-1)?.path, `/v3/channels/sms/US/TEN_DLC/campaigns/${id}`);
    assert.deepEqual(await api.getMarket('US', 'TEN_DLC', harbor.id), before);
  });

  test('a sandbox brand change sends compliance.brand', async () => {
    const api = apiFor(mock, { allowWrites: true, sandbox: true });
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    await api.patchBrand('US', 'TEN_DLC', { city: 'Salem' }, { profileId: harbor.id, idempotencyKey: key() });
    const sent = writes().at(-1);
    assert.equal(sent?.method, 'PATCH');
    assert.equal(sent?.path, '/v3/channels/sms/US/TEN_DLC');
    assert.deepEqual(sent?.body, { compliance: { brand: { city: 'Salem' } }, sandbox: true });
    assert.equal((await api.getMarket('US', 'TEN_DLC', harbor.id))?.compliance?.brand?.city, 'Portland');
  });

  test('a sandbox profile is not created', async () => {
    const api = apiFor(mock, { allowWrites: true, sandbox: true });
    const before = (await api.listSenderProfiles(1, 100)).pagination.total_count;
    await api.createSenderProfile({ name: 'Sandbox Cafe', shortName: 'SANDBOX', idempotencyKey: key() });
    assert.equal(writes().at(-1)?.sandbox, true);
    assert.equal((await api.listSenderProfiles(1, 100)).pagination.total_count, before);
  });

  test('with sandbox false the write is applied and carries no sandbox flag', async () => {
    const api = apiFor(mock, { allowWrites: true, sandbox: false });
    const birch = await profileByName(api, 'Birch Law Office');
    const answer = await api.openMarket(open(birch.id));
    assert.equal(answer.status, 'PENDING_REVIEW');
    assert.equal(writes().at(-1)?.sandbox, false);
    assert.equal((await api.getMarket('US', 'TEN_DLC', birch.id))?.status, 'PENDING_REVIEW');
  });

  test('addCampaign posts the fields at the top level', async () => {
    const api = apiFor(mock, { allowWrites: true, sandbox: true });
    const maple = await profileByName(api, 'Maple Street Dental');
    const fields = body().compliance.campaign as Record<string, unknown>;
    await api.addCampaign(fields, { profileId: maple.id, idempotencyKey: key() });
    const sent = writes().at(-1);
    assert.equal(sent?.path, '/v3/channels/sms/US/TEN_DLC/campaigns');
    assert.equal(((sent?.body ?? {}) as Record<string, unknown>).volume, '1500');
  });

  test('every write sends an idempotency key', async () => {
    const api = apiFor(mock, { allowWrites: true, sandbox: true });
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    await api.patchBrand('US', 'TEN_DLC', { city: 'Salem' }, { profileId: harbor.id, idempotencyKey: 'brand-key-1' });
    assert.equal(writes().at(-1)?.idempotencyKey, 'brand-key-1');
  });
});

describe('SentApiError', () => {
  const api = apiFor(mock, { allowWrites: true, sandbox: false });

  test('400 carries the code, the details by field, the request id and the doc link', async () => {
    const birch = await profileByName(api, 'Birch Law Office');
    const error = await failure(() => api.openMarket({ ...open(birch.id), compliance: { brand: { legal_name: '' }, campaign: null } }));
    assert.equal(error.name, 'SentApiError');
    assert.equal(error.status, 400);
    assert.equal(error.code, 'VALIDATION_001');
    assert.ok(error.details && 'compliance.brand.legal_name' in error.details);
    assert.match(error.requestId ?? '', /^req_/);
    assert.equal(error.docUrl, 'https://docs.sent.dm/reference/api/error-catalog');
    assert.match(error.message, /validation failed/i);
    assert.equal(writes().at(-1)?.status, 400);
  });

  test('401 for a bad key is AUTH_002', async () => {
    const bad = apiFor(mock, { apiKey: 'not-the-key' });
    const error = await failure(() => bad.me());
    assert.equal(error.status, 401);
    assert.equal(error.code, 'AUTH_002');
    assert.equal(error.details, null);
    assert.match(error.requestId ?? '', /^req_/);
  });

  test('a bad key fails every read, including the ones that map 404 to null', async () => {
    const bad = apiFor(mock, { apiKey: 'not-the-key' });
    assert.equal((await failure(() => bad.getMarket('US', 'TEN_DLC'))).code, 'AUTH_002');
    assert.equal((await failure(() => bad.listCampaigns())).code, 'AUTH_002');
  });

  test('404 on a write is RESOURCE_010 for an unknown campaign', async () => {
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    const error = await failure(() => api.patchCampaign('00000000-0000-4000-8000-000000000999', { help_message: 'Harbor Bike Repair: email help@harbor.example.com, reply STOP to opt out.' }, { profileId: harbor.id, idempotencyKey: key() }));
    assert.equal(error.status, 404);
    assert.equal(error.code, 'RESOURCE_010');
  });

  test('404 for an unknown profile header on a read is an error, not null', async () => {
    const error = await failure(() => api.me().then(() => api.getChannels('00000000-0000-4000-8000-000000000999')));
    assert.equal(error.status, 404);
    assert.equal(error.code, 'RESOURCE_004');
  });

  test('409 CONFLICT_025 when the market already exists', async () => {
    const error = await failure(() => api.openMarket({ ...open(''), profileId: undefined }));
    assert.equal(error.status, 409);
    assert.equal(error.code, 'CONFLICT_025');
  });

  test('409 RESOURCE_007 for a filed campaign nobody asked to correct', async () => {
    const cedar = await profileByName(api, 'Cedar Pet Care');
    const market = await api.getMarket('US', 'TEN_DLC', cedar.id);
    const error = await failure(() => api.patchCampaign(market?.compliance?.campaigns?.[0]?.id as string, { description: 'Cedar Pet Care sends visit reminders to clients who book a sitter with us.' }, { profileId: cedar.id, idempotencyKey: key() }));
    assert.equal(error.status, 409);
    assert.equal(error.code, 'RESOURCE_007');
  });

  test('422 CONFLICT_005 when an idempotency key is used for another body', async () => {
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    const market = await api.getMarket('US', 'TEN_DLC', harbor.id);
    const id = market?.compliance?.campaigns?.[0]?.id as string;
    const same = key('reuse');
    await api.patchCampaign(id, { description: 'Harbor Bike Repair sends pickup notices to customers who left a bike with us.' }, { profileId: harbor.id, idempotencyKey: same });
    const error = await failure(() => api.patchCampaign(id, { description: 'Harbor Bike Repair sends repair quotes and pickup notices to customers of the shop.' }, { profileId: harbor.id, idempotencyKey: same }));
    assert.equal(error.status, 422);
    assert.equal(error.code, 'CONFLICT_005');
  });

  test('a server that cannot be reached gives a SentApiError with no status', async () => {
    const dead = await startTestMock();
    const url = dead.url;
    await dead.close();
    const lost = createRegistrationApi({ apiKey: MOCK_API_KEY, baseUrl: url, maxRetries: 0, timeoutMs: 2000 });
    const error = await failure(() => lost.me());
    assert.equal(error.status, null);
    assert.equal(error.code, null);
    assert.match(error.message, /could not be reached/);
  });
});

describe('idempotency', () => {
  const api = apiFor(mock, { allowWrites: true, sandbox: false });

  test('the same key and body replays the first answer and applies the change once', async () => {
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    const market = await api.getMarket('US', 'TEN_DLC', harbor.id);
    const id = market?.compliance?.campaigns?.[0]?.id as string;
    const change = { description: 'Harbor Bike Repair sends pickup notices to customers who left a bike with us.' };
    const options = { profileId: harbor.id, idempotencyKey: key('same') };
    const first = await api.patchCampaign(id, change, options);
    const second = await api.patchCampaign(id, change, options);
    assert.deepEqual(second, first);
    assert.equal(first.status, 'PENDING_REVIEW');
    assert.equal(writes().filter((request) => request.status === 200).length, 2);
    assert.equal((await api.getMarket('US', 'TEN_DLC', harbor.id))?.compliance?.campaigns?.length, 1);
  });

  test('a new profile is created once for one key', async () => {
    const request = { name: 'Fir Street Bakery', shortName: 'FIRBAKERY', idempotencyKey: key('profile') };
    const first = await api.createSenderProfile(request);
    const second = await api.createSenderProfile(request);
    assert.equal(second.id, first.id);
    const page = await api.listSenderProfiles(1, 100);
    assert.equal(page.profiles.filter((profile) => profile.name === 'Fir Street Bakery').length, 1);
  });

  test('the same key for another body is CONFLICT_005', async () => {
    const id = key('profile');
    await api.createSenderProfile({ name: 'Elm Cafe', shortName: 'ELMCAFE', idempotencyKey: id });
    const error = await failure(() => api.createSenderProfile({ name: 'Elm Cafe Two', shortName: 'ELMCAFE', idempotencyKey: id }));
    assert.equal(error.status, 422);
    assert.equal(error.code, 'CONFLICT_005');
  });

  test('two different keys create two profiles', async () => {
    await api.createSenderProfile({ name: 'Oak Florist', shortName: 'OAKFLOR', idempotencyKey: key() });
    await api.createSenderProfile({ name: 'Oak Florist', shortName: 'OAKFLOR', idempotencyKey: key() });
    const page = await api.listSenderProfiles(1, 100);
    assert.equal(page.profiles.filter((profile) => profile.name === 'Oak Florist').length, 2);
  });
});

describe('toSentApiError', () => {
  test('a SentApiError is returned as it is', () => {
    const error = new SentApiError({ status: 400, code: 'X', message: 'm' });
    assert.equal(toSentApiError(error), error);
  });

  test('any other error becomes a SentApiError with its message', () => {
    const error = toSentApiError(new Error('boom'));
    assert.equal(error.status, null);
    assert.equal(error.message, 'boom');
    assert.equal(toSentApiError('text').message, 'text');
  });

  test('a SentApiError defaults its optional parts to null', () => {
    const error = new SentApiError({ status: null, code: null, message: 'm' });
    assert.deepEqual([error.details, error.requestId, error.docUrl], [null, null, null]);
  });
});

describe('a sandbox write that Sent does not confirm', () => {
  // A server that answers 202 with a market and no X-Sandbox header, as Sent would if it had not detected the flag and had applied the request.
  async function silentSent(): Promise<{ url: string; close: () => Promise<void>; seen: string[] }> {
    const seen: string[] = [];
    const server = createServer((request, response) => {
      seen.push(`${request.method} ${request.url}`);
      response.writeHead(202, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ success: true, data: { country: 'US', number_type: 'TEN_DLC', status: 'PROVISIONING' } }));
    });
    const listening = Promise.withResolvers<void>();
    server.listen(0, '127.0.0.1', () => listening.resolve());
    await listening.promise;
    const { port } = server.address() as AddressInfo;
    return {
      url: `http://127.0.0.1:${port}`,
      seen,
      close: () => {
        const closed = Promise.withResolvers<void>();
        server.close(() => closed.resolve());
        return closed.promise;
      },
    };
  }

  test('is an error and not a result, with the request id and a plain sentence', async () => {
    const silent = await silentSent();
    try {
      const api = createRegistrationApi({ apiKey: MOCK_API_KEY, baseUrl: silent.url, allowWrites: true, sandbox: true, maxRetries: 0 });
      const error = await failure(() => api.addCampaign({ description: 'x' }, { idempotencyKey: key('silent') }));
      assert.equal(error.code, 'SANDBOX_NOT_CONFIRMED');
      assert.equal(error.status, 202);
      assert.match(error.message, /X-Sandbox: true/);
      assert.match(error.message, /may have been applied/);
      assert.equal(silent.seen.length, 1);
    } finally {
      await silent.close();
    }
  });

  test('a client that writes for real does not ask for the header', async () => {
    const silent = await silentSent();
    try {
      const api = createRegistrationApi({ apiKey: MOCK_API_KEY, baseUrl: silent.url, allowWrites: true, sandbox: false, maxRetries: 0 });
      assert.equal((await api.addCampaign({ description: 'x' }, { idempotencyKey: key('real') })).status, 'PROVISIONING');
    } finally {
      await silent.close();
    }
  });

  test('the mock confirms every sandbox write it answers', async () => {
    const api = apiFor(mock, { allowWrites: true, sandbox: true });
    const profile = await profileByName(api, 'Birch Law Office');
    assert.equal((await api.openMarket(open(profile.id))).status, 'PROVISIONING');
  });
});
