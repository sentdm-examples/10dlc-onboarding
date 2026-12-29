import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SentApiError } from '../src/errors';
import { CAMPAIGN_EXPLANATIONS, explainApiError, explainCampaign, explainMarket, explainVetting, REASON_EXPLANATIONS, STATUS_EXPLANATIONS } from '../src/explain';
import { CAMPAIGN_STATUSES, CHANNEL_STATUSES, REASON_CODES, VETTING_STATUSES } from '../src/types';

const apiError = (code: string | null, details: Record<string, string[]> | null = null, message = 'Sent said no.', docUrl: string | null = null) => new SentApiError({ status: 409, code, message, details, docUrl });

describe('reason codes', () => {
  test('CHANNEL_001 to CHANNEL_011 each have an explanation', () => {
    assert.deepEqual(Object.keys(REASON_EXPLANATIONS).sort(), [...REASON_CODES].sort());
    assert.equal(REASON_CODES.length, 11);
    for (const code of REASON_CODES) {
      const found = REASON_EXPLANATIONS[code];
      assert.ok(found, code);
      assert.ok(found.headline && found.meaning && found.source, code);
      assert.ok(found.steps.length > 0, code);
      assert.ok(['you', 'sent', 'registry', 'nobody'].includes(found.holder), code);
    }
  });

  test('who holds the next move for the codes of a 10DLC market', () => {
    const holder = (code: string) => REASON_EXPLANATIONS[code]?.holder;
    assert.equal(holder('CHANNEL_001'), 'you');
    assert.equal(holder('CHANNEL_002'), 'you');
    assert.equal(holder('CHANNEL_003'), 'you');
    assert.equal(holder('CHANNEL_009'), 'registry');
    assert.equal(holder('CHANNEL_010'), 'sent');
    assert.equal(holder('CHANNEL_011'), 'sent');
    assert.equal(holder('CHANNEL_004'), 'sent');
  });

  test('the WhatsApp codes say that they do not apply to 10DLC', () => {
    for (const code of ['CHANNEL_006', 'CHANNEL_007']) assert.match(REASON_EXPLANATIONS[code]?.meaning ?? '', /does not apply to a 10DLC market/);
  });

  test('CHANNEL_002 names the campaign PATCH and CHANNEL_003 says to contact support', () => {
    assert.match(REASON_EXPLANATIONS.CHANNEL_002?.steps.join(' ') ?? '', /PENDING_REVIEW/);
    assert.match(REASON_EXPLANATIONS.CHANNEL_003?.steps.join(' ') ?? '', /contact support/i);
  });

  test('every status has a fallback explanation', () => {
    for (const status of CHANNEL_STATUSES) assert.ok(STATUS_EXPLANATIONS[status]?.headline, status);
  });
});

describe('explainMarket', () => {
  test('null means no market yet and waits on you', () => {
    const found = explainMarket(null);
    assert.equal(found.headline, 'No US 10DLC market yet');
    assert.equal(found.holder, 'you');
    assert.match(found.steps.join(' '), /POST \/v3\/channels\/sms/);
    assert.match(found.steps.join(' '), /TEN_DLC/);
  });

  test('the reason code wins over the status', () => {
    assert.equal(explainMarket({ status: 'ACTION_NEEDED', reason_code: 'CHANNEL_002' }), REASON_EXPLANATIONS.CHANNEL_002);
    assert.equal(explainMarket({ status: 'PENDING_REVIEW', reason_code: 'CHANNEL_009' }), REASON_EXPLANATIONS.CHANNEL_009);
    assert.equal(explainMarket({ status: 'PROVISIONING', reason_code: 'CHANNEL_010' }), REASON_EXPLANATIONS.CHANNEL_010);
  });

  test('ACTIVE is live even when a stale reason code is there', () => {
    assert.equal(explainMarket({ status: 'ACTIVE', reason_code: 'CHANNEL_002' }).headline, 'Live');
    assert.equal(explainMarket({ status: 'ACTIVE' }).holder, 'nobody');
  });

  test('without a reason code the status explains it', () => {
    assert.equal(explainMarket({ status: 'PENDING_REVIEW' }), STATUS_EXPLANATIONS.PENDING_REVIEW);
    assert.equal(explainMarket({ status: 'INACTIVE' }).headline, REASON_EXPLANATIONS.CHANNEL_008?.headline);
    assert.equal(explainMarket({ status: 'PROVISIONING' }).headline, REASON_EXPLANATIONS.CHANNEL_011?.headline);
  });

  test('an unknown reason code falls back to the status', () => {
    assert.equal(explainMarket({ status: 'ACTION_NEEDED', reason_code: 'CHANNEL_099' }), STATUS_EXPLANATIONS.ACTION_NEEDED);
  });

  test('an unknown status is said as it is', () => {
    const found = explainMarket({ status: 'SOMETHING_NEW' });
    assert.equal(found.headline, 'SOMETHING_NEW');
    assert.match(found.meaning, /not one the docs list/);
  });

  test('a market with no status', () => {
    assert.equal(explainMarket({}).headline, 'Unknown status');
  });
});

describe('explainCampaign', () => {
  test('every campaign status has its own explanation', () => {
    assert.deepEqual(Object.keys(CAMPAIGN_EXPLANATIONS).sort(), [...CAMPAIGN_STATUSES].sort());
    const headlines = CAMPAIGN_STATUSES.map((status) => explainCampaign({ status }).headline);
    assert.equal(new Set(headlines).size, 5);
  });

  test('who holds the move', () => {
    const holder = (status: string) => explainCampaign({ status }).holder;
    assert.deepEqual(['ACTIVE', 'PENDING_REVIEW', 'ACTION_NEEDED', 'DECLINED', 'INACTIVE'].map(holder), ['nobody', 'registry', 'you', 'you', 'you']);
  });

  test('ACTION_NEEDED warns about the volume tier and DECLINED about support', () => {
    assert.match(explainCampaign({ status: 'ACTION_NEEDED' }).steps.join(' '), /CONFLICT_017/);
    assert.match(explainCampaign({ status: 'DECLINED' }).steps.join(' '), /support/);
  });

  test('INACTIVE mentions CONFLICT_020', () => {
    assert.match(explainCampaign({ status: 'INACTIVE' }).meaning, /CONFLICT_020/);
  });

  test('an inherited campaign starts with the note and drops the send instruction', () => {
    const own = explainCampaign({ status: 'ACTION_NEEDED' });
    const inherited = explainCampaign({ status: 'ACTION_NEEDED', inherit: true });
    assert.match(inherited.steps[0] ?? '', /belongs to your organization/);
    assert.ok(own.steps.some((step) => step.startsWith('Send only')));
    assert.ok(!inherited.steps.some((step) => step.startsWith('Send only')));
    assert.equal(inherited.headline, own.headline);
  });

  test('inherit false changes nothing', () => {
    assert.equal(explainCampaign({ status: 'ACTIVE', inherit: false }), CAMPAIGN_EXPLANATIONS.ACTIVE);
  });

  test('no status or an unknown one', () => {
    assert.equal(explainCampaign({}).headline, 'No status');
    assert.equal(explainCampaign({ status: 'WEIRD' }).headline, 'WEIRD');
    assert.equal(explainCampaign({ status: 'WEIRD' }).holder, 'nobody');
  });
});

describe('explainVetting', () => {
  test('undefined means the brand is not registered yet', () => {
    const found = explainVetting(undefined);
    assert.equal(found.headline, 'Not registered yet');
    assert.match(found.meaning, /no registration id/);
  });

  test('null means there is no vetting record', () => {
    const found = explainVetting(null);
    assert.equal(found.headline, 'No vetting record');
    assert.match(found.meaning, /score/);
  });

  test('ACTIVE with a score', () => {
    const found = explainVetting({ score: 78, status: 'ACTIVE' });
    assert.equal(found.headline, 'Vetting score 78');
    assert.match(found.meaning, /score of 78 out of 100/);
  });

  test('ACTIVE without a score yet', () => {
    const found = explainVetting({ score: null, status: 'ACTIVE' });
    assert.equal(found.headline, 'Vetted, no score yet');
    assert.match(found.meaning, /no score yet/);
  });

  test('PENDING says the score does not count yet', () => {
    const found = explainVetting({ score: null, status: 'PENDING' });
    assert.equal(found.headline, 'Vetting pending');
    assert.match(found.meaning, /does not count yet/);
  });

  test('UNSCORE', () => {
    const found = explainVetting({ score: null, status: 'UNSCORE' });
    assert.equal(found.headline, 'Not scored');
    assert.match(found.meaning, /UNSCORE/);
  });

  test('FAILED', () => {
    const found = explainVetting({ score: 40, status: 'FAILED' });
    assert.equal(found.headline, 'Vetting failed');
    assert.match(found.meaning, /no score counts/);
  });

  test('EXPIRED', () => {
    const found = explainVetting({ score: 70, status: 'EXPIRED' });
    assert.equal(found.headline, 'Vetting expired');
    assert.match(found.meaning, /expires_at/);
  });

  test('a score of an unscored vet is said as a score of a PENDING one', () => {
    assert.match(explainVetting({ score: 55, status: 'PENDING' }).meaning, /score of 55 out of 100/);
  });

  test('an unknown status and a null status', () => {
    assert.equal(explainVetting({ score: null, status: 'NEW' }).headline, 'NEW');
    assert.equal(explainVetting({ score: null, status: null }).headline, 'Unknown vetting status');
  });

  test('all five statuses have a distinct headline', () => {
    const headlines = VETTING_STATUSES.map((status) => explainVetting({ score: 50, status }).headline);
    assert.equal(new Set(headlines).size, 5);
  });
});

describe('explainApiError', () => {
  test('CONFLICT_017 is the volume tier lock', () => {
    const found = explainApiError(apiError('CONFLICT_017'));
    assert.equal(found.headline, 'The volume tier is locked');
    assert.match(found.steps.join(' '), /2,000/);
    assert.match(found.steps.join(' '), /new campaign/);
  });

  test('CONFLICT_020 is a campaign out of service', () => {
    const found = explainApiError(apiError('CONFLICT_020'));
    assert.equal(found.headline, 'The campaign is out of service');
    assert.match(found.steps.join(' '), /POST \/v3\/channels\/sms\/US\/TEN_DLC\/campaigns/);
  });

  test('RESOURCE_007 says the campaign is filed', () => {
    const found = explainApiError(apiError('RESOURCE_007'));
    assert.match(found.headline, /filed/);
    assert.match(found.steps.join(' '), /ACTION_NEEDED/);
  });

  test('RESOURCE_009 says there is no brand', () => {
    const found = explainApiError(apiError('RESOURCE_009'));
    assert.equal(found.headline, 'No brand for this profile');
    assert.match(found.steps.join(' '), /inherit/);
  });

  test('RESOURCE_010 says the campaign is not one of the market', () => {
    const found = explainApiError(apiError('RESOURCE_010'));
    assert.match(found.headline, /not one of the market/);
    assert.match(found.steps.join(' '), /compliance\.campaigns/);
  });

  test('VALIDATION_001 lists each field of the details', () => {
    const found = explainApiError(apiError('VALIDATION_001', { volume: ['volume must be a string.'], 'compliance.brand.website': ['Bad URL.', 'Too long.'] }));
    assert.equal(found.headline, 'Sent refused the request body');
    assert.deepEqual(found.steps, ['volume: volume must be a string.', 'compliance.brand.website: Bad URL. Too long.']);
  });

  test('VALIDATION_001 without details says what Sent wrote', () => {
    // A real answer for a campaign added before the brand is registered: a message about the account, and no fields.
    const found = explainApiError(apiError('VALIDATION_001', null, 'This market\u2019s identity is not registered yet.'));
    assert.deepEqual(found.steps, ['This market\u2019s identity is not registered yet.']);
  });

  test('another code uses the message, then the details, then the doc link', () => {
    const plain = explainApiError(apiError('CONFLICT_025', null, 'Already there.', 'https://docs.sent.dm/reference/api/error-catalog'));
    assert.equal(plain.headline, 'Already there.');
    assert.deepEqual(plain.steps, ['Read https://docs.sent.dm/reference/api/error-catalog.']);
    const detailed = explainApiError(apiError('CONFLICT_025', { name: ['Taken.'] }, 'Already there.'));
    assert.deepEqual(detailed.steps, ['name: Taken.']);
    assert.deepEqual(explainApiError(apiError(null)).steps, ['Read the error catalog entry for the code.']);
  });
});
