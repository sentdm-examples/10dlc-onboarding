import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildOpenMarketBody, curlOf, INHERIT_BODY, normalizeBrand, normalizeCampaign, normalizeUseCases, previewRequest } from '../src/requests';
import { sampleDraft } from '../src/wizard';

const draft = () => structuredClone(sampleDraft());

describe('normalizeBrand', () => {
  test('trims values and drops empty ones', () => {
    assert.deepEqual(normalizeBrand({ legal_name: '  Maple Street Dental LLC ', city: '', state: '   ', website: undefined }), { legal_name: 'Maple Street Dental LLC' });
  });

  test('keeps every field of a full brand', () => {
    const { brand } = draft();
    assert.deepEqual(normalizeBrand(brand), brand);
  });

  test('keeps the keys it is given and invents none', () => {
    assert.deepEqual(normalizeBrand({}), {});
  });
});

describe('normalizeCampaign', () => {
  test('volume is a string, also when it was typed as a number', () => {
    assert.deepEqual(normalizeCampaign({ volume: 1500 }), { volume: '1500' });
    assert.deepEqual(normalizeCampaign({ volume: ' 1500 ' }), { volume: '1500' });
  });

  test('empty fields are dropped', () => {
    assert.deepEqual(normalizeCampaign({ description: '', help_message: '   ', volume: '' }), {});
  });

  test('samples are trimmed and empty ones dropped', () => {
    const out = normalizeCampaign({ use_cases: [{ use_case: ' CUSTOMER_CARE ', sample_messages: ['  Hello there, Harbor Bike Repair. Reply STOP.  ', '', '   '] }] });
    assert.deepEqual(out.use_cases, [{ use_case: 'CUSTOMER_CARE', sample_messages: ['Hello there, Harbor Bike Repair. Reply STOP.'] }]);
  });

  test('a use case with no samples stays, with an empty list', () => {
    assert.deepEqual(normalizeCampaign({ use_cases: [{ use_case: 'MARKETING', sample_messages: [] }] }).use_cases, [{ use_case: 'MARKETING', sample_messages: [] }]);
  });

  test('use_cases is left out when it is not a list', () => {
    assert.equal('use_cases' in normalizeCampaign({ use_cases: 'x' as never }), false);
  });

  test('a full campaign keeps its fields and gets a string volume', () => {
    const { campaign } = draft();
    const out = normalizeCampaign(campaign);
    assert.equal(out.volume, '1500');
    assert.equal(out.description, campaign.description);
    assert.equal(Object.keys(out).length, Object.keys(campaign).length);
  });

  test('does not change its input', () => {
    const { campaign } = draft();
    const before = JSON.stringify(campaign);
    normalizeCampaign(campaign);
    assert.equal(JSON.stringify(campaign), before);
  });

  test('normalizeUseCases accepts undefined', () => {
    assert.deepEqual(normalizeUseCases(undefined), []);
  });
});

describe('buildOpenMarketBody', () => {
  test('is the shape of the docs example: country, number_type and compliance with brand and campaign', () => {
    const { brand, campaign } = draft();
    const body = buildOpenMarketBody({ brand, campaign });
    assert.deepEqual(Object.keys(body), ['country', 'number_type', 'compliance']);
    assert.equal(body.country, 'US');
    assert.equal(body.number_type, 'TEN_DLC');
    assert.deepEqual(Object.keys(body.compliance), ['brand', 'campaign']);
    assert.equal(body.compliance.brand.legal_name, 'Juniper Home Services LLC');
    assert.equal(body.compliance.campaign?.volume, '1500');
    assert.equal(Array.isArray(body.compliance.campaign?.use_cases), true);
  });

  test('without a campaign the compliance holds the brand only', () => {
    const body = buildOpenMarketBody({ brand: draft().brand });
    assert.deepEqual(Object.keys(body.compliance), ['brand']);
  });

  test('never carries a sandbox flag or a key', () => {
    const text = JSON.stringify(buildOpenMarketBody(draft()));
    assert.doesNotMatch(text, /sandbox|api_key|x-api-key/i);
  });

  test('INHERIT_BODY inherits the brand and the campaign', () => {
    assert.deepEqual(INHERIT_BODY, { country: 'US', number_type: 'TEN_DLC', compliance: { brand: { inherit: true }, campaign: { inherit: true } } });
  });
});

describe('previewRequest', () => {
  const body = { description: 'x' };

  test('puts sandbox true first in the body', () => {
    const request = previewRequest({ method: 'PATCH', path: '/v3/x', body, idempotencyKey: 'k1' });
    assert.deepEqual(Object.keys(request.body), ['sandbox', 'description']);
    assert.equal(request.body.sandbox, true);
  });

  test('sandbox false leaves the body as it is', () => {
    const request = previewRequest({ method: 'POST', path: '/v3/x', body, idempotencyKey: 'k1', sandbox: false });
    assert.deepEqual(request.body, body);
  });

  test('never holds a key value, only the variable name', () => {
    const request = previewRequest({ method: 'POST', path: '/v3/channels/sms', body, idempotencyKey: 'k1', profileId: 'p1' });
    assert.equal(request.headers['x-api-key'], '$SENT_DM_API_KEY');
    assert.doesNotMatch(JSON.stringify(request), /mock_key|sk_|sent_(live|test)/);
  });

  test('carries the idempotency key and the profile header when there is a profile', () => {
    const withProfile = previewRequest({ method: 'POST', path: '/v3/x', body, idempotencyKey: 'abc', profileId: 'p1' });
    assert.equal(withProfile.headers['Idempotency-Key'], 'abc');
    assert.equal(withProfile.headers['x-profile-id'], 'p1');
    assert.equal(withProfile.headers['Content-Type'], 'application/json');
    assert.equal('x-profile-id' in previewRequest({ method: 'POST', path: '/v3/x', body, idempotencyKey: 'abc' }).headers, false);
  });

  test('does not change the body it is given', () => {
    previewRequest({ method: 'POST', path: '/v3/x', body, idempotencyKey: 'abc' });
    assert.deepEqual(body, { description: 'x' });
  });
});

describe('curlOf', () => {
  const request = previewRequest({ method: 'PATCH', path: '/v3/channels/sms/US/TEN_DLC/campaigns/c1', body: { help_message: "Maple Street Dental: it's open, email help@maple.example.com" }, idempotencyKey: 'k-1', profileId: 'p-1' });

  test('starts with the method and the quoted address on the default host', () => {
    const lines = curlOf(request).split(' \\\n');
    assert.equal(lines[0], "curl -X PATCH 'https://api.sent.dm/v3/channels/sms/US/TEN_DLC/campaigns/c1'");
  });

  test('uses the base url it is given', () => {
    assert.match(curlOf(request, 'http://127.0.0.1:4710'), /^curl -X PATCH 'http:\/\/127\.0\.0\.1:4710\/v3\//);
  });

  test('puts the key variable in double quotes so the shell fills it in, and every other header in single quotes', () => {
    const text = curlOf(request);
    assert.ok(text.includes('-H "x-api-key: $SENT_DM_API_KEY"'));
    assert.ok(text.includes("-H 'Idempotency-Key: k-1'"));
    assert.ok(text.includes("-H 'x-profile-id: p-1'"));
    assert.ok(text.includes("-H 'Content-Type: application/json'"));
  });

  test('quotes a single quote in the body so that the command stays one argument', () => {
    const text = curlOf(request);
    assert.ok(text.includes(`it'\\''s open`));
    const body = text.split("\n  -d ")[1] as string;
    assert.ok(body.startsWith("'{"));
    assert.ok(body.endsWith("}'"));
  });

  test('the body is indented JSON with sandbox first', () => {
    const body = curlOf(request).split("\n  -d '")[1] as string;
    assert.match(body, /^\{\n {2}"sandbox": true,/);
  });

  test('a quote in the address is quoted too', () => {
    const odd = { ...request, path: "/v3/it's" };
    assert.ok(curlOf(odd).startsWith(`curl -X PATCH 'https://api.sent.dm/v3/it'\\''s'`));
  });

  test('lines are joined with a backslash continuation', () => {
    const lines = curlOf(request).split('\n');
    const head = lines.slice(0, lines.findIndex((line) => line.startsWith('  -d ')));
    assert.ok(head.length >= 5);
    assert.ok(head.every((line) => line.endsWith(' \\')));
    assert.ok(curlOf(request).includes(" \\\n  -H "));
  });

  test('holds no real key even with the mock address', () => {
    assert.doesNotMatch(curlOf(request, 'http://127.0.0.1:4710'), /mock_key_for_offline_demo_only/);
  });
});
