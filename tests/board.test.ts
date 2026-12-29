import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import type { RunningMock } from '../scripts/mock-sent';
import { buildBoard, type BoardRow, campaignRow, readMarketRow, sortRows } from '../src/board';
import type { SenderProfile, SmsMarket } from '../src/types';
import { apiFor, control, fakeApi, profileByName, startTestMock } from './helpers';

let mock: RunningMock;
before(async () => {
  mock = await startTestMock();
});
after(() => mock.close());

const rowOf = (rows: BoardRow[], owner: string, country = 'US'): BoardRow => {
  const found = rows.find((row) => row.owner === owner && row.country === country);
  assert.ok(found, `no row for ${owner} ${country}`);
  return found;
};

describe('buildBoard against the mock seeds', () => {
  let rows: BoardRow[];
  let board: Awaited<ReturnType<typeof buildBoard>>;
  before(async () => {
    await control(mock, '/reset');
    board = await buildBoard(apiFor(mock), { now: () => new Date('2026-12-01T00:00:00.000Z') });
    rows = board.rows;
  });

  test('has a row for each market of the organization and of each profile', () => {
    assert.equal(rows.length, 10);
    assert.equal(board.profilesRead, 8);
    assert.equal(board.profilesTotal, 8);
    assert.equal(board.truncated, false);
    assert.equal(board.generatedAt, '2026-12-01T00:00:00.000Z');
  });

  test('sorts what waits on you first, then the registry, then Sent, then what is live', () => {
    assert.deepEqual(
      rows.map((row) => `${row.owner}/${row.country}/${row.stage.waitingOn}`),
      [
        'Birch Law Office/US/you',
        'Cedar Pet Care/US/you',
        'Harbor Bike Repair/US/you',
        'Juniper Home Services/US/registry',
        'Alder Yoga Studio/US/sent',
        'Fern Garden Supply/US/sent',
        'Lantern Books/US/nobody',
        'Maple Street Dental/US/nobody',
        'Your organization/GB/nobody',
        'Your organization/US/nobody',
      ],
    );
  });

  test('Maple Street Dental is live with a vetting score and an active number', () => {
    const row = rowOf(rows, 'Maple Street Dental');
    assert.equal(row.status, 'ACTIVE');
    assert.equal(row.reasonCode, null);
    assert.equal(row.stage.stage, 'live');
    assert.equal(row.stage.canSend, true);
    assert.deepEqual(row.numbers, { total: 1, active: 1 });
    assert.equal(row.attention, false);
    assert.equal(row.brand?.businessName, 'Maple Street Dental');
    assert.equal(row.brand?.vetting?.score, 78);
    assert.equal(row.brand?.vettingHeadline, 'Vetting score 78');
    assert.equal(row.campaigns[0]?.status, 'ACTIVE');
    assert.equal(row.campaigns[0]?.volume, '800');
    assert.equal(row.campaigns[0]?.tier, 'low');
    assert.equal(row.numberType, 'TEN_DLC');
    assert.equal(row.error, null);
  });

  test('Juniper Home Services is in review', () => {
    const row = rowOf(rows, 'Juniper Home Services');
    assert.equal(row.status, 'PENDING_REVIEW');
    assert.equal(row.reasonCode, 'CHANNEL_009');
    assert.equal(row.stage.stage, 'in_review');
    assert.equal(row.explanation.holder, 'registry');
    assert.equal(row.attention, false);
    assert.equal(row.campaigns[0]?.editability.editable, 'maybe');
    assert.equal(row.campaigns[0]?.tier, 'low');
    assert.equal(row.brand?.vettingHeadline, 'No vetting record');
  });

  test('Harbor Bike Repair needs a correction, CHANNEL_002', () => {
    const row = rowOf(rows, 'Harbor Bike Repair');
    assert.equal(row.status, 'ACTION_NEEDED');
    assert.equal(row.reasonCode, 'CHANNEL_002');
    assert.equal(row.stage.stage, 'needs_correction');
    assert.equal(row.attention, true);
    assert.equal(row.campaigns[0]?.status, 'ACTION_NEEDED');
    assert.equal(row.campaigns[0]?.editability.editable, 'yes');
    assert.match(row.reason ?? '', /consent narrative/);
    assert.equal(row.shortName, 'HARBORBIKE');
  });

  test('Cedar Pet Care was rejected, CHANNEL_003, and its campaign is declined', () => {
    const row = rowOf(rows, 'Cedar Pet Care');
    assert.equal(row.reasonCode, 'CHANNEL_003');
    assert.equal(row.stage.stage, 'rejected');
    assert.equal(row.attention, true);
    assert.equal(row.campaigns[0]?.status, 'DECLINED');
    assert.equal(row.campaigns[0]?.editability.editable, 'no');
  });

  test('Alder Yoga Studio is INACTIVE with a lapsed number', () => {
    const row = rowOf(rows, 'Alder Yoga Studio');
    assert.equal(row.status, 'INACTIVE');
    assert.equal(row.reasonCode, 'CHANNEL_008');
    assert.equal(row.stage.stage, 'lapsed');
    assert.deepEqual(row.numbers, { total: 1, active: 0 });
    assert.equal(row.campaigns[0]?.status, 'INACTIVE');
  });

  test('Lantern Books inherits the brand and the campaign of the organization', () => {
    const row = rowOf(rows, 'Lantern Books');
    assert.equal(row.status, 'ACTIVE');
    assert.equal(row.brand?.inherit, true);
    assert.equal(row.campaigns.length, 1);
    assert.equal(row.campaigns[0]?.inherit, true);
    assert.equal(row.campaigns[0]?.editability.editable, 'no');
    assert.equal(row.campaigns[0]?.tier, 'standard');
    assert.equal(row.checked, false);
  });

  test('Birch Law Office has not started and the console offers the US 10DLC registration', () => {
    const row = rowOf(rows, 'Birch Law Office');
    assert.equal(row.status, null);
    assert.equal(row.stage.stage, 'not_started');
    assert.equal(row.country, 'US');
    assert.equal(row.numberType, 'TEN_DLC');
    assert.equal(row.attention, true);
    assert.deepEqual(row.campaigns, []);
    assert.equal(row.brand, null);
    assert.equal(row.checked, false);
    assert.match(row.key, /^[0-9a-f-]{36}:US:TEN_DLC$/);
    assert.equal(row.explanation.headline, 'No US 10DLC market yet');
  });

  test('Fern Garden Supply is being set up and has no campaign', () => {
    const row = rowOf(rows, 'Fern Garden Supply');
    assert.equal(row.status, 'PROVISIONING');
    assert.equal(row.reasonCode, 'CHANNEL_011');
    assert.equal(row.stage.stage, 'setting_up');
    assert.deepEqual(row.campaigns, []);
    assert.equal(row.brand?.vetting, undefined);
    assert.equal(row.brand?.vettingHeadline, 'Not registered yet');
  });

  test('the organization has a US row and a GB row, and no profile id', () => {
    const us = rowOf(rows, 'Your organization');
    assert.equal(us.profileId, null);
    assert.equal(us.key, 'organization:US:TEN_DLC');
    assert.equal(us.brand?.vetting?.score, 82);
    assert.equal(us.campaigns[0]?.tier, 'standard');
    const gb = rowOf(rows, 'Your organization', 'GB');
    assert.equal(gb.numberType, 'ALPHANUMERIC');
    assert.equal(gb.key, 'organization:GB:ALPHANUMERIC');
    assert.deepEqual(gb.numbers, { total: 1, active: 1 });
  });

  test('row keys are unique', () => {
    assert.equal(new Set(rows.map((row) => row.key)).size, rows.length);
  });

  test('every row has an explanation and a stage', () => {
    for (const row of rows) {
      assert.ok(row.explanation.headline, row.key);
      assert.ok(row.stage.label, row.key);
    }
  });
});

describe('the single read replaces the unchecked reason of the list read', () => {
  before(() => control(mock, '/reset'));

  test('the list read says requirements were not checked', async () => {
    const api = apiFor(mock);
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    const listed = harbor.channels?.sms?.[0];
    assert.match(listed?.reason ?? '', /Compliance requirements have not been checked/);
    assert.equal(listed?.compliance, undefined);
  });

  test('the row carries the reason of the market read and is marked checked', async () => {
    const board = await buildBoard(apiFor(mock));
    for (const name of ['Harbor Bike Repair', 'Cedar Pet Care', 'Juniper Home Services', 'Fern Garden Supply', 'Alder Yoga Studio']) {
      const row = rowOf(board.rows, name);
      assert.equal(row.checked, true, name);
      assert.doesNotMatch(row.reason ?? '', /have not been checked/, name);
    }
  });

  test('an ACTIVE market is not read again, so it is not checked', async () => {
    mock.requests.length = 0;
    const board = await buildBoard(apiFor(mock));
    assert.equal(rowOf(board.rows, 'Maple Street Dental').checked, false);
    const profileReads = mock.requests.filter((request) => request.path === '/v3/channels/sms/US/TEN_DLC' && request.profileId !== null);
    assert.equal(profileReads.length, 5);
    assert.ok(!profileReads.some((request) => request.profileId === (board.rows.find((row) => row.owner === 'Maple Street Dental')?.profileId ?? '')));
  });

  test('the market read carries the profile header', async () => {
    mock.requests.length = 0;
    const board = await buildBoard(apiFor(mock));
    const harbor = rowOf(board.rows, 'Harbor Bike Repair');
    assert.ok(mock.requests.some((request) => request.path === '/v3/channels/sms/US/TEN_DLC' && request.profileId === harbor.profileId));
  });
});

describe('maxProfiles and paging', () => {
  before(() => control(mock, '/reset'));

  test('stops at maxProfiles, says truncated and still reports the total', async () => {
    const board = await buildBoard(apiFor(mock), { maxProfiles: 3 });
    assert.equal(board.profilesRead, 3);
    assert.equal(board.profilesTotal, 8);
    assert.equal(board.truncated, true);
    assert.equal(board.rows.filter((row) => row.profileId !== null).length, 3);
    assert.equal(board.rows.filter((row) => row.profileId === null).length, 2);
  });

  test('is not truncated when the account has exactly maxProfiles', async () => {
    const board = await buildBoard(apiFor(mock), { maxProfiles: 8 });
    assert.equal(board.profilesRead, 8);
    assert.equal(board.truncated, false);
  });

  test('reads several pages of a small page size', async () => {
    mock.requests.length = 0;
    const board = await buildBoard(apiFor(mock), { pageSize: 3 });
    assert.equal(board.profilesRead, 8);
    assert.equal(board.truncated, false);
    assert.equal(mock.requests.filter((request) => request.path === '/v3/sender-profiles').length, 3);
  });

  test('a page size over 100 is read as 100', async () => {
    const seen: number[] = [];
    const api = fakeApi({
      listSenderProfiles: async (_page, size) => {
        seen.push(size);
        return { profiles: [], pagination: { has_more: false, total_count: 0 } };
      },
    });
    await buildBoard(api, { pageSize: 500 });
    assert.deepEqual(seen, [100]);
  });

  test('truncates when a page holds more than maxProfiles and has no more pages', async () => {
    const profiles = Array.from({ length: 5 }, (_, i): SenderProfile => ({ id: `p${i}`, name: `Profile ${i}`, channels: { sms: [] } }));
    const api = fakeApi({ listSenderProfiles: async () => ({ profiles, pagination: { has_more: false, total_count: 5 } }) });
    const board = await buildBoard(api, { maxProfiles: 2 });
    assert.equal(board.profilesRead, 2);
    assert.equal(board.truncated, true);
  });

  test('stops on an empty page even if it claims more', async () => {
    const api = fakeApi({ listSenderProfiles: async () => ({ profiles: [], pagination: { has_more: true } }) });
    const board = await buildBoard(api);
    assert.equal(board.profilesRead, 0);
    assert.equal(board.profilesTotal, null);
  });
});

describe('a failing market read', () => {
  const pending: SmsMarket = { country: 'US', number_type: 'TEN_DLC', status: 'PENDING_REVIEW', reason_code: 'CHANNEL_009', reason: 'Listed.' };
  const profiles: SenderProfile[] = [
    { id: 'p-bad', name: 'Harbor Bike Repair', channels: { sms: [pending] } },
    { id: 'p-good', name: 'Cedar Pet Care', channels: { sms: [pending] } },
  ];

  test('yields a row with the error and keeps the others', async () => {
    const api = fakeApi({
      listSenderProfiles: async () => ({ profiles, pagination: { has_more: false, total_count: 2 } }),
      getMarket: async (_country, _type, profileId) => {
        if (profileId === 'p-bad') throw new Error('Sent answered 500.');
        return { ...pending, reason: 'Checked.' };
      },
    });
    const board = await buildBoard(api);
    const bad = rowOf(board.rows, 'Harbor Bike Repair');
    assert.equal(bad.error, 'Sent answered 500.');
    assert.equal(bad.checked, false);
    assert.equal(bad.reason, 'Listed.');
    assert.equal(bad.status, 'PENDING_REVIEW');
    const good = rowOf(board.rows, 'Cedar Pet Care');
    assert.equal(good.error, null);
    assert.equal(good.checked, true);
    assert.equal(good.reason, 'Checked.');
  });

  test('a thrown value that is not an Error is written as text', async () => {
    const api = fakeApi({
      listSenderProfiles: async () => ({ profiles: [profiles[0] as SenderProfile], pagination: {} }),
      getMarket: async () => {
        throw 'plain text';
      },
    });
    assert.equal((await buildBoard(api)).rows[0]?.error, 'plain text');
  });

  test('a failure of the channel read or the profile list is not swallowed', async () => {
    await assert.rejects(buildBoard(fakeApi({ getChannels: async () => Promise.reject(new Error('channels down')) })), /channels down/);
    await assert.rejects(buildBoard(fakeApi({ listSenderProfiles: async () => Promise.reject(new Error('list down')) })), /list down/);
  });

  test('a market that reads as null keeps the listed market', async () => {
    const api = fakeApi({ listSenderProfiles: async () => ({ profiles: [profiles[0] as SenderProfile], pagination: {} }), getMarket: async () => null });
    const row = (await buildBoard(api)).rows[0];
    assert.equal(row?.status, 'PENDING_REVIEW');
    assert.equal(row?.checked, false);
    assert.equal(row?.error, null);
  });
});

describe('what the board reads', () => {
  test('only GET requests, and no write ever leaves with a read only client', async () => {
    await control(mock, '/reset');
    mock.requests.length = 0;
    await buildBoard(apiFor(mock));
    assert.equal(mock.requests.length, 7);
    assert.ok(mock.requests.every((request) => request.method === 'GET'));
    assert.ok(mock.requests.every((request) => request.status === 200));
  });

  test('it reads the channels, the profile list and the single markets', async () => {
    mock.requests.length = 0;
    await buildBoard(apiFor(mock));
    const paths = new Set(mock.requests.map((request) => request.path));
    assert.ok(paths.has('/v3/channels'));
    assert.ok(paths.has('/v3/sender-profiles'));
    assert.ok(paths.has('/v3/channels/sms/US/TEN_DLC'));
  });

  test('does not read more than the concurrency says', async () => {
    let running = 0;
    let most = 0;
    const markets: SenderProfile[] = Array.from({ length: 9 }, (_, i) => ({ id: `p${i}`, name: `Profile ${i}`, channels: { sms: [{ country: 'US', number_type: 'TEN_DLC', status: 'PENDING_REVIEW' }] } }));
    const api = fakeApi({
      listSenderProfiles: async () => ({ profiles: markets, pagination: { has_more: false } }),
      getMarket: async () => {
        running++;
        most = Math.max(most, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running--;
        return { country: 'US', number_type: 'TEN_DLC', status: 'PENDING_REVIEW' };
      },
    });
    await buildBoard(api, { concurrency: 2 });
    assert.ok(most <= 2 && most >= 1, String(most));
  });
});

describe('buildBoard on fakes', () => {
  test('an empty account has no rows', async () => {
    const board = await buildBoard(fakeApi());
    assert.deepEqual(board.rows, []);
    assert.equal(board.profilesRead, 0);
  });

  test('a profile with no SMS market is a not started row, read from its compliance', async () => {
    const profile: SenderProfile = { id: 'p1', name: 'Harbor Bike Repair', short_name: 'HARBOR', channels: { sms: [] }, compliance: { brand: { business_name: 'Harbor Bike Repair', inherit: false }, campaigns: [{ id: 'c1', status: 'PENDING_REVIEW', volume: '2000' }] } };
    const board = await buildBoard(fakeApi({ listSenderProfiles: async () => ({ profiles: [profile], pagination: {} }) }));
    const row = board.rows[0];
    assert.equal(row?.stage.stage, 'not_started');
    assert.equal(row?.brand?.businessName, 'Harbor Bike Repair');
    assert.equal(row?.campaigns[0]?.tier, 'standard');
  });

  test('a market of another country is shown without a single read', async () => {
    const profile: SenderProfile = { id: 'p1', name: 'Harbor Bike Repair', channels: { sms: [{ country: 'GB', number_type: 'ALPHANUMERIC', status: 'ACTIVE', numbers: [{ status: 'ACTIVE' }] }] } };
    const api = fakeApi({ listSenderProfiles: async () => ({ profiles: [profile], pagination: {} }) });
    const board = await buildBoard(api);
    assert.equal(board.rows[0]?.country, 'GB');
    assert.equal(api.calls.getMarket, undefined);
  });

  test('a TEN_DLC market of the organization that is not ACTIVE is read on its own path', async () => {
    const listed: SmsMarket = { country: 'US', number_type: 'TEN_DLC', status: 'PENDING_REVIEW', reason: 'Listed.' };
    const api = fakeApi({ getChannels: async () => ({ sms: [listed] }), getMarket: async () => ({ ...listed, reason: 'Checked.' }) });
    const row = (await buildBoard(api)).rows[0];
    assert.equal(row?.reason, 'Checked.');
    assert.equal(row?.checked, true);
    assert.deepEqual(api.calls.getMarket?.[0], ['US', 'TEN_DLC']);
  });

  test('a market with no number type is keyed as none', async () => {
    const api = fakeApi({ getChannels: async () => ({ sms: [{ country: 'US', number_type: null, status: 'PROVISIONING' }] }) });
    const row = (await buildBoard(api)).rows[0];
    assert.equal(row?.key, 'organization:US:none');
    assert.equal(row?.numberType, null);
  });
});

describe('sortRows, campaignRow and readMarketRow', () => {
  test('sortRows does not change its input and gives the same order for a shuffled one', async () => {
    await control(mock, '/reset');
    const { rows } = await buildBoard(apiFor(mock));
    const shuffled = [...rows].reverse();
    const copy = [...shuffled];
    assert.deepEqual(sortRows(shuffled).map((row) => row.key), rows.map((row) => row.key));
    assert.deepEqual(shuffled, copy);
  });

  test('inside one group rows are sorted by owner and then by country', async () => {
    const { rows } = await buildBoard(apiFor(mock));
    const nobody = rows.filter((row) => row.stage.waitingOn === 'nobody').map((row) => row.owner);
    assert.deepEqual(nobody, [...nobody].sort((a, b) => a.localeCompare(b)));
  });

  test('campaignRow reads tier, use cases and inheritance', () => {
    const row = campaignRow({ id: 'c1', status: 'ACTION_NEEDED', volume: '1999', use_cases: [{ use_case: 'MARKETING', sample_messages: [] }, { use_case: 'CUSTOMER_CARE', sample_messages: [] }] });
    assert.deepEqual([row.id, row.status, row.inherit, row.volume, row.tier], ['c1', 'ACTION_NEEDED', false, '1999', 'low']);
    assert.deepEqual(row.useCases, ['MARKETING', 'CUSTOMER_CARE']);
    assert.equal(row.headline, 'Sent it back for correction');
    assert.equal(campaignRow({ volume: '2000' }).tier, 'standard');
    assert.equal(campaignRow({ volume: 'abc' }).tier, null);
    assert.equal(campaignRow({}).id, null);
    assert.equal(campaignRow({ inherit: true, status: 'ACTIVE' }).inherit, true);
  });

  test('readMarketRow reads one market with the profile header and marks it checked', async () => {
    const api = apiFor(mock);
    const harbor = await profileByName(api, 'Harbor Bike Repair');
    const { row, market } = await readMarketRow(api, harbor.id);
    assert.equal(market?.status, 'ACTION_NEEDED');
    assert.equal(row.checked, true);
    assert.equal(row.profileId, harbor.id);
    assert.equal(row.stage.stage, 'needs_correction');
  });

  test('readMarketRow for the organization has no profile id', async () => {
    const { row } = await readMarketRow(apiFor(mock), null);
    assert.equal(row.profileId, null);
    assert.equal(row.owner, 'Your organization');
    assert.equal(row.status, 'ACTIVE');
  });

  test('readMarketRow for a profile with no market is a not started row', async () => {
    const api = apiFor(mock);
    const birch = await profileByName(api, 'Birch Law Office');
    const { row, market } = await readMarketRow(api, birch.id);
    assert.equal(market, null);
    assert.equal(row.checked, false);
    assert.equal(row.stage.stage, 'not_started');
  });
});

// Recorded from a real account on 2026-12-29, with the names and ids made up. In the list read, a US TEN_DLC market that is not ACTIVE carries a placeholder status and says in
// Sent's own words that its requirements were not checked. The market's own read is the one that says what is outstanding, and the board must show that one.
describe('a list read that has not checked the market', () => {
  const NOT_CHECKED = 'Compliance requirements have not been checked. Read GET /v3/channels/sms/US/TEN_DLC to check what is outstanding.';
  const listed = (extra: Partial<SmsMarket>): SmsMarket => ({ country: 'US', number_type: 'TEN_DLC', status: 'PROVISIONING', reason_code: 'CHANNEL_011', reason: `Sent is setting this market up. ${NOT_CHECKED}`, ...extra });
  const profile = (id: string, name: string, market: SmsMarket): SenderProfile => ({ id, name, channels: { sms: [market] } });
  const outstanding: SmsMarket = {
    country: 'US',
    number_type: 'TEN_DLC',
    status: 'ACTION_NEEDED',
    reason_code: 'CHANNEL_001',
    reason: 'Waiting on you: brand.legal_name, brand.tax_id, brand.tax_id_type and 18 more still outstanding. Send brand.legal_name, brand.tax_id, brand.tax_id_type and 7 more with PATCH /v3/channels/sms/US/TEN_DLC.',
    compliance: { brand: { business_name: 'Cedar Pet Care' }, campaigns: [] },
  };
  const inReview: SmsMarket = {
    country: 'US',
    number_type: 'TEN_DLC',
    status: 'ACTION_NEEDED',
    reason_code: 'CHANNEL_001',
    reason: 'Waiting on you: brand.legal_name still outstanding. Send it with PATCH /v3/channels/sms/US/TEN_DLC.',
    compliance: { brand: { business_name: 'Harbor Bike Repair' }, campaigns: [{ id: 'c2822bc6-0000-4000-8000-000000000001', status: 'PENDING_REVIEW', use_cases: [{ use_case: 'CUSTOMER_CARE', sample_messages: ['x'] }], volume: '10000' }] },
  };
  const profiles = [
    profile('00000000-0000-4000-8000-0000000000a1', 'Cedar Pet Care', listed({})),
    profile('00000000-0000-4000-8000-0000000000a2', 'Harbor Bike Repair', listed({ status: 'PENDING_REVIEW', reason_code: 'CHANNEL_009', reason: `Your campaign c2822bc6 is awaiting submission or review by The Campaign Registry and the carriers. ${NOT_CHECKED}` })),
    profile('00000000-0000-4000-8000-0000000000a3', 'Maple Street Dental', listed({ status: 'PROVISIONING' })),
  ];
  const reads: string[] = [];
  const api = () =>
    fakeApi({
      getChannels: async () => ({ sms: [] }),
      listSenderProfiles: async () => ({ profiles, pagination: { has_more: false, total_count: 3 } }),
      getMarket: async (_country, _type, profileId) => {
        reads.push(String(profileId));
        if (profileId === profiles[0]?.id) return outstanding;
        if (profileId === profiles[1]?.id) return inReview;
        return { ...(profiles[2]?.channels?.sms?.[0] as SmsMarket), reason: 'Sent is setting this market up. Nothing is needed from you.' };
      },
    });

  test('shows what the market says when read on its own, not the placeholder of the list', async () => {
    const board = await buildBoard(api());
    const cedar = rowOf(board.rows, 'Cedar Pet Care');
    assert.deepEqual([cedar.status, cedar.reasonCode, cedar.checked, cedar.stage.waitingOn], ['ACTION_NEEDED', 'CHANNEL_001', true, 'you']);
    assert.match(cedar.reason ?? '', /Waiting on you: brand\.legal_name/);
    assert.doesNotMatch(cedar.reason ?? '', /have not been checked/);
  });

  test('a market whose list status was PENDING_REVIEW is ACTION_NEEDED when its own read says so, with the campaign still in review', async () => {
    const harbor = rowOf((await buildBoard(api())).rows, 'Harbor Bike Repair');
    assert.deepEqual([harbor.status, harbor.reasonCode, harbor.checked], ['ACTION_NEEDED', 'CHANNEL_001', true]);
    assert.deepEqual(harbor.campaigns.map((entry) => entry.status), ['PENDING_REVIEW']);
  });

  test('a market that is set up by Sent stays PROVISIONING, and every market that is not ACTIVE is read once on its own path', async () => {
    reads.length = 0;
    const board = await buildBoard(api());
    assert.equal(rowOf(board.rows, 'Maple Street Dental').status, 'PROVISIONING');
    assert.deepEqual([...reads].sort(), profiles.map((entry) => entry.id).sort());
  });
});
