import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { explainMarket } from '../src/explain';
import {
  applyChannelEvent,
  CAMPAIGN_TRANSITIONS,
  CHANNEL_TRANSITIONS,
  campaignEditability,
  diffMarket,
  EVENT_INFO,
  initialState,
  isDocumentedMove,
  type Stage,
  stageOf,
} from '../src/lifecycle';
import { CAMPAIGN_STATUSES, CHANNEL_STATUSES, type ChannelEvent, REASON_CODES, type SmsMarket } from '../src/types';

const stage = (status: string | null, reason_code: string | null = null): Stage => stageOf({ status, reason_code }).stage;

const event = (change: Partial<ChannelEvent> = {}): ChannelEvent => ({
  event: 'channel.submitted',
  timestamp: '2026-12-01T10:00:00.000Z',
  requestId: null,
  channel: 'sms',
  status: 'PENDING_REVIEW',
  accountId: null,
  country: 'US',
  numberType: 'TEN_DLC',
  senderValue: null,
  reasonCode: 'CHANNEL_009',
  reason: null,
  updatedAt: null,
  compliance: null,
  ...change,
});

describe('stageOf', () => {
  test('a market the account does not hold is not started and waits on you', () => {
    const info = stageOf(null);
    assert.equal(info.stage, 'not_started');
    assert.equal(info.waitingOn, 'you');
    assert.equal(info.canSend, false);
  });

  test('ACTIVE is live and the only stage that can send', () => {
    assert.equal(stage('ACTIVE'), 'live');
    assert.equal(stageOf({ status: 'ACTIVE' }).canSend, true);
    assert.equal(stageOf({ status: 'ACTIVE' }).waitingOn, 'nobody');
    for (const status of ['PROVISIONING', 'ACTION_NEEDED', 'PENDING_REVIEW', 'INACTIVE']) assert.equal(stageOf({ status }).canSend, false, status);
  });

  test('ACTIVE stays live with a stale reason code', () => {
    assert.equal(stage('ACTIVE', 'CHANNEL_002'), 'live');
  });

  test('PENDING_REVIEW is in review and waits on the registry', () => {
    assert.equal(stage('PENDING_REVIEW', 'CHANNEL_009'), 'in_review');
    assert.equal(stage('PENDING_REVIEW'), 'in_review');
    assert.equal(stageOf({ status: 'PENDING_REVIEW' }).waitingOn, 'registry');
  });

  test('PROVISIONING is setting up, or acquiring a number with CHANNEL_010', () => {
    assert.equal(stage('PROVISIONING', 'CHANNEL_011'), 'setting_up');
    assert.equal(stage('PROVISIONING'), 'setting_up');
    assert.equal(stage('PROVISIONING', 'CHANNEL_010'), 'acquiring_number');
    assert.equal(stageOf({ status: 'PROVISIONING', reason_code: 'CHANNEL_010' }).waitingOn, 'sent');
  });

  test('ACTION_NEEDED depends on the reason code', () => {
    assert.equal(stage('ACTION_NEEDED', 'CHANNEL_001'), 'needs_information');
    assert.equal(stage('ACTION_NEEDED', 'CHANNEL_002'), 'needs_correction');
    assert.equal(stage('ACTION_NEEDED', 'CHANNEL_003'), 'rejected');
    assert.equal(stage('ACTION_NEEDED', 'CHANNEL_004'), 'suspended');
    assert.equal(stage('ACTION_NEEDED', 'CHANNEL_005'), 'setup_failed');
  });

  test('ACTION_NEEDED with no reason code or another one needs information', () => {
    assert.equal(stage('ACTION_NEEDED'), 'needs_information');
    assert.equal(stage('ACTION_NEEDED', 'CHANNEL_099'), 'needs_information');
    assert.equal(stage('ACTION_NEEDED', 'CHANNEL_009'), 'needs_information');
  });

  test('who waits on whom for each ACTION_NEEDED stage', () => {
    const who = (code: string) => stageOf({ status: 'ACTION_NEEDED', reason_code: code }).waitingOn;
    assert.deepEqual(['CHANNEL_001', 'CHANNEL_002', 'CHANNEL_003', 'CHANNEL_004', 'CHANNEL_005'].map(who), ['you', 'you', 'you', 'sent', 'sent']);
  });

  test('INACTIVE is lapsed whatever the reason code', () => {
    assert.equal(stage('INACTIVE', 'CHANNEL_008'), 'lapsed');
    assert.equal(stage('INACTIVE'), 'lapsed');
    assert.equal(stageOf({ status: 'INACTIVE' }).label, 'No sender');
  });

  test('an unknown or missing status falls back to setting up', () => {
    assert.equal(stage('SOMETHING_NEW'), 'setting_up');
    assert.equal(stage(null), 'setting_up');
  });

  test('every status and every reason code gives a stage with a label', () => {
    for (const status of CHANNEL_STATUSES) {
      for (const code of [null, ...REASON_CODES]) {
        const info = stageOf({ status, reason_code: code });
        assert.ok(info.label && info.waitingOn && info.stage, `${status} ${code}`);
      }
    }
  });

  test('the same stage always has the same label', () => {
    assert.equal(stageOf({ status: 'ACTIVE' }).label, 'Live');
    assert.equal(stageOf({ status: 'PENDING_REVIEW' }).label, 'In review');
    assert.equal(stageOf(null).label, 'Not started');
  });
});

describe('the transition tables', () => {
  test('CHANNEL_TRANSITIONS has an entry for each channel status and only lists statuses', () => {
    assert.deepEqual(Object.keys(CHANNEL_TRANSITIONS).sort(), [...CHANNEL_STATUSES].sort());
    for (const targets of Object.values(CHANNEL_TRANSITIONS)) for (const target of targets) assert.ok((CHANNEL_STATUSES as readonly string[]).includes(target), target);
  });

  test('CAMPAIGN_TRANSITIONS has an entry for each campaign status', () => {
    assert.deepEqual(Object.keys(CAMPAIGN_TRANSITIONS).sort(), [...CAMPAIGN_STATUSES].sort());
    assert.deepEqual(CAMPAIGN_TRANSITIONS.INACTIVE, []);
  });

  test('the documented moves of a market', () => {
    assert.deepEqual([...CHANNEL_TRANSITIONS.PENDING_REVIEW].sort(), ['ACTION_NEEDED', 'ACTIVE', 'PROVISIONING']);
    assert.deepEqual([...CHANNEL_TRANSITIONS.ACTION_NEEDED].sort(), ['PENDING_REVIEW', 'PROVISIONING']);
    assert.deepEqual([...CHANNEL_TRANSITIONS.PROVISIONING].sort(), ['ACTION_NEEDED', 'ACTIVE', 'PENDING_REVIEW']);
    assert.deepEqual([...CHANNEL_TRANSITIONS.ACTIVE].sort(), ['ACTIVE', 'INACTIVE']);
    assert.deepEqual(CHANNEL_TRANSITIONS.INACTIVE, ['PROVISIONING']);
  });

  test('isDocumentedMove agrees with the table for every pair', () => {
    for (const from of CHANNEL_STATUSES) {
      for (const to of CHANNEL_STATUSES) {
        const expected = from === to || CHANNEL_TRANSITIONS[from].includes(to);
        assert.equal(isDocumentedMove(from, to), expected, `${from} to ${to}`);
      }
    }
  });

  test('no move is documented from ACTIVE to PENDING_REVIEW or from INACTIVE to ACTIVE', () => {
    assert.equal(isDocumentedMove('ACTIVE', 'PENDING_REVIEW'), false);
    assert.equal(isDocumentedMove('INACTIVE', 'ACTIVE'), false);
    assert.equal(isDocumentedMove('ACTIVE', 'ACTION_NEEDED'), false);
  });

  test('a first status, an unchanged one and an unknown one', () => {
    assert.equal(isDocumentedMove(null, 'PENDING_REVIEW'), true);
    assert.equal(isDocumentedMove('PENDING_REVIEW', null), true);
    assert.equal(isDocumentedMove('ACTIVE', 'ACTIVE'), true);
    assert.equal(isDocumentedMove('MYSTERY', 'ACTIVE'), false);
  });
});

describe('initialState', () => {
  test('of no market', () => {
    const state = initialState(null);
    assert.equal(state.status, null);
    assert.equal(state.stage.stage, 'not_started');
    assert.deepEqual(state.history, []);
    assert.equal(state.updatedAt, null);
  });

  test('of a market', () => {
    const state = initialState({ status: 'ACTION_NEEDED', reason_code: 'CHANNEL_002', reason: 'Fix it.' });
    assert.deepEqual([state.status, state.reasonCode, state.reason, state.stage.stage], ['ACTION_NEEDED', 'CHANNEL_002', 'Fix it.', 'needs_correction']);
  });
});

describe('applyChannelEvent', () => {
  test('applies the status, the reason and the stage, and adds a timeline entry', () => {
    const next = applyChannelEvent(initialState(null), event());
    assert.equal(next.status, 'PENDING_REVIEW');
    assert.equal(next.reasonCode, 'CHANNEL_009');
    assert.equal(next.stage.stage, 'in_review');
    assert.equal(next.updatedAt, '2026-12-01T10:00:00.000Z');
    assert.equal(next.history.length, 1);
    assert.deepEqual(
      [next.history[0]?.event, next.history[0]?.label, next.history[0]?.documented],
      ['channel.submitted', 'Filed', true],
    );
  });

  test('the whole approved lifecycle in order is documented', () => {
    let state = initialState(null);
    const steps: [string, string, string | null, string][] = [
      ['channel.submitted', 'PENDING_REVIEW', 'CHANNEL_009', '2026-12-01T10:00:00.000Z'],
      ['channel.approved', 'PROVISIONING', 'CHANNEL_010', '2026-12-01T10:05:00.000Z'],
      ['channel.activated', 'ACTIVE', null, '2026-12-01T10:10:00.000Z'],
    ];
    for (const [name, status, reasonCode, at] of steps) state = applyChannelEvent(state, event({ event: name, status, reasonCode, timestamp: at }));
    assert.deepEqual(state.history.map((entry) => entry.event), ['channel.submitted', 'channel.approved', 'channel.activated']);
    assert.ok(state.history.every((entry) => entry.documented));
    assert.equal(state.stage.stage, 'live');
    assert.equal(state.stage.canSend, true);
    assert.deepEqual(state.history.map((entry) => entry.label), ['Filed', 'Approved', 'Live']);
  });

  test('the correction lifecycle goes to ACTION_NEEDED and back', () => {
    let state = applyChannelEvent(initialState(null), event());
    state = applyChannelEvent(state, event({ event: 'channel.changes_requested', status: 'ACTION_NEEDED', reasonCode: 'CHANNEL_002', timestamp: '2026-12-01T11:00:00.000Z' }));
    assert.equal(state.stage.stage, 'needs_correction');
    state = applyChannelEvent(state, event({ timestamp: '2026-12-01T12:00:00.000Z' }));
    assert.equal(state.stage.stage, 'in_review');
    assert.equal(state.history.length, 3);
    assert.ok(state.history.every((entry) => entry.documented));
  });

  test('an event older than the last one applied is ignored, and the same object returns', () => {
    const first = applyChannelEvent(initialState(null), event({ timestamp: '2026-12-01T10:10:00.000Z', status: 'ACTIVE', reasonCode: null, event: 'channel.activated' }));
    const late = applyChannelEvent(first, event({ timestamp: '2026-12-01T10:00:00.000Z' }));
    assert.equal(late, first);
    assert.equal(late.status, 'ACTIVE');
    assert.equal(late.history.length, 1);
  });

  test('an event at the same time as the last one is applied', () => {
    const first = applyChannelEvent(initialState(null), event());
    const same = applyChannelEvent(first, event({ event: 'channel.changes_requested', status: 'ACTION_NEEDED', reasonCode: 'CHANNEL_002' }));
    assert.equal(same.history.length, 2);
  });

  test('updatedAt of the payload is the time of the event when it is present', () => {
    const state = applyChannelEvent(initialState(null), event({ timestamp: '2026-12-01T10:00:00.000Z', updatedAt: '2026-12-01T09:59:00.000Z' }));
    assert.equal(state.updatedAt, '2026-12-01T09:59:00.000Z');
    const late = applyChannelEvent(state, event({ timestamp: '2026-12-01T09:00:00.000Z', updatedAt: '2026-12-01T09:30:00.000Z' }));
    assert.equal(late, state);
  });

  test('an undocumented move is flagged and still applied', () => {
    const live = applyChannelEvent(initialState(null), event({ event: 'channel.activated', status: 'ACTIVE', reasonCode: null }));
    const odd = applyChannelEvent(live, event({ event: 'channel.submitted', status: 'PENDING_REVIEW', timestamp: '2026-12-01T11:00:00.000Z' }));
    assert.equal(odd.status, 'PENDING_REVIEW');
    assert.equal(odd.history.at(-1)?.documented, false);
    assert.equal(odd.history[0]?.documented, true);
  });

  test('ACTIVE staying ACTIVE on channel.submitted is documented', () => {
    const live = applyChannelEvent(initialState(null), event({ event: 'channel.activated', status: 'ACTIVE', reasonCode: null }));
    const again = applyChannelEvent(live, event({ event: 'channel.submitted', status: 'ACTIVE', reasonCode: null, timestamp: '2026-12-01T11:00:00.000Z' }));
    assert.equal(again.status, 'ACTIVE');
    assert.equal(again.history.at(-1)?.documented, true);
    assert.equal(again.history.at(-1)?.label, 'Filed');
    assert.equal(again.stage.stage, 'live');
  });

  test('an event without a status keeps the status it has', () => {
    const state = applyChannelEvent(applyChannelEvent(initialState(null), event()), event({ status: null, event: 'channel.submitted', timestamp: '2026-12-01T10:30:00.000Z' }));
    assert.equal(state.status, 'PENDING_REVIEW');
  });

  test('an event the docs do not name keeps its own name as label', () => {
    const state = applyChannelEvent(initialState(null), event({ event: 'channel.surprise' }));
    assert.equal(state.history[0]?.label, 'channel.surprise');
  });

  test('does not change the state it is given', () => {
    const before = initialState(null);
    applyChannelEvent(before, event());
    assert.deepEqual(before.history, []);
    assert.equal(before.status, null);
  });

  test('the reason of the event replaces the earlier one', () => {
    const state = applyChannelEvent(initialState({ status: 'ACTION_NEEDED', reason_code: 'CHANNEL_002', reason: 'Old.' }), event({ reason: null }));
    assert.equal(state.reason, null);
    assert.equal(state.reasonCode, 'CHANNEL_009');
  });

  test('EVENT_INFO describes every sub-type the docs list', () => {
    assert.deepEqual(Object.keys(EVENT_INFO).sort(), ['channel.activated', 'channel.approved', 'channel.changes_requested', 'channel.deactivated', 'channel.rejected', 'channel.removed', 'channel.submitted']);
    for (const info of Object.values(EVENT_INFO)) assert.ok(info.label && info.meaning);
  });
});

describe('diffMarket', () => {
  const market = (status: string | null, reason_code: string | null, campaigns: { id?: string; status?: string }[] = []): SmsMarket => ({ country: 'US', number_type: 'TEN_DLC', status, reason_code, compliance: { campaigns } });

  test('no change gives no entry', () => {
    const same = market('PENDING_REVIEW', 'CHANNEL_009', [{ id: 'c1', status: 'PENDING_REVIEW' }]);
    assert.deepEqual(diffMarket(same, structuredClone(same)), []);
    assert.deepEqual(diffMarket(null, null), []);
  });

  test('a status change is a market change with the explanation of the new state', () => {
    const [change] = diffMarket(market('PENDING_REVIEW', 'CHANNEL_009'), market('PROVISIONING', 'CHANNEL_010'));
    assert.equal(change?.kind, 'market');
    assert.equal(change?.id, null);
    assert.equal(change?.from, 'PENDING_REVIEW');
    assert.equal(change?.to, 'PROVISIONING');
    assert.equal(change?.reasonCode, 'CHANNEL_010');
    assert.match(change?.summary ?? '', /went from PENDING_REVIEW to PROVISIONING/);
    assert.match(change?.summary ?? '', new RegExp(explainMarket({ status: 'PROVISIONING', reason_code: 'CHANNEL_010' }).headline));
  });

  test('a new reason code on the same status is a change', () => {
    const changes = diffMarket(market('ACTION_NEEDED', 'CHANNEL_001'), market('ACTION_NEEDED', 'CHANNEL_002'));
    assert.equal(changes.length, 1);
    assert.equal(changes[0]?.from, 'ACTION_NEEDED');
    assert.equal(changes[0]?.to, 'ACTION_NEEDED');
    assert.equal(changes[0]?.reasonCode, 'CHANNEL_002');
  });

  test('a market that appears or disappears', () => {
    const appeared = diffMarket(null, market('PROVISIONING', 'CHANNEL_011'));
    assert.equal(appeared[0]?.from, null);
    assert.match(appeared[0]?.summary ?? '', /from not held to PROVISIONING/);
    const gone = diffMarket(market('ACTIVE', null), null);
    assert.equal(gone[0]?.to, null);
    assert.match(gone[0]?.summary ?? '', /to not held/);
  });

  test('a campaign status change names the campaign', () => {
    const changes = diffMarket(market('PENDING_REVIEW', 'CHANNEL_009', [{ id: 'c1', status: 'PENDING_REVIEW' }]), market('PENDING_REVIEW', 'CHANNEL_009', [{ id: 'c1', status: 'ACTIVE' }]));
    assert.equal(changes.length, 1);
    assert.deepEqual([changes[0]?.kind, changes[0]?.id, changes[0]?.from, changes[0]?.to], ['campaign', 'c1', 'PENDING_REVIEW', 'ACTIVE']);
    assert.match(changes[0]?.summary ?? '', /campaign went from PENDING_REVIEW to ACTIVE/);
  });

  test('a new campaign has no earlier status', () => {
    const changes = diffMarket(market('ACTION_NEEDED', 'CHANNEL_001'), market('ACTION_NEEDED', 'CHANNEL_001', [{ id: 'c2', status: 'PENDING_REVIEW' }]));
    assert.deepEqual([changes[0]?.kind, changes[0]?.from, changes[0]?.to], ['campaign', null, 'PENDING_REVIEW']);
    assert.match(changes[0]?.summary ?? '', /from new to PENDING_REVIEW/);
  });

  test('the market and its campaigns can change together, market first', () => {
    const changes = diffMarket(
      market('PENDING_REVIEW', 'CHANNEL_009', [{ id: 'a', status: 'PENDING_REVIEW' }, { id: 'b', status: 'ACTIVE' }]),
      market('ACTION_NEEDED', 'CHANNEL_002', [{ id: 'a', status: 'ACTION_NEEDED' }, { id: 'b', status: 'ACTIVE' }]),
    );
    assert.deepEqual(changes.map((change) => [change.kind, change.id]), [['market', null], ['campaign', 'a']]);
  });

  test('a campaign that disappears is not reported', () => {
    assert.deepEqual(diffMarket(market('ACTIVE', null, [{ id: 'a', status: 'ACTIVE' }]), market('ACTIVE', null, [])), []);
  });
});

describe('campaignEditability', () => {
  test('ACTION_NEEDED can be changed', () => {
    const found = campaignEditability({ status: 'ACTION_NEEDED' });
    assert.equal(found.editable, 'yes');
    assert.match(found.why, /back in review/);
  });

  test('PENDING_REVIEW may be changed, and Sent answers 409 when it is filed', () => {
    const found = campaignEditability({ status: 'PENDING_REVIEW' });
    assert.equal(found.editable, 'maybe');
    assert.match(found.why, /409/);
  });

  test('DECLINED, INACTIVE and ACTIVE cannot be changed, each with its own reason', () => {
    const reasons = ['DECLINED', 'INACTIVE', 'ACTIVE'].map((status) => {
      const found = campaignEditability({ status });
      assert.equal(found.editable, 'no', status);
      return found.why;
    });
    assert.equal(new Set(reasons).size, 3);
    assert.match(reasons[0] as string, /support/);
    assert.match(reasons[1] as string, /new campaign/);
  });

  test('an inherited campaign cannot be changed, whatever its status', () => {
    for (const status of CAMPAIGN_STATUSES) {
      const found = campaignEditability({ status, inherit: true });
      assert.equal(found.editable, 'no', status);
      assert.match(found.why, /organization/);
    }
  });

  test('inherit false or null does not block', () => {
    assert.equal(campaignEditability({ status: 'ACTION_NEEDED', inherit: false }).editable, 'yes');
    assert.equal(campaignEditability({ status: 'ACTION_NEEDED', inherit: null }).editable, 'yes');
  });

  test('a missing or unknown status is maybe', () => {
    assert.equal(campaignEditability({}).editable, 'maybe');
    assert.equal(campaignEditability({ status: null }).editable, 'maybe');
    assert.equal(campaignEditability({ status: 'WEIRD' }).editable, 'maybe');
  });

  test('every campaign status gives an answer with a reason', () => {
    for (const status of CAMPAIGN_STATUSES) assert.ok(campaignEditability({ status }).why.length > 10, status);
  });
});
