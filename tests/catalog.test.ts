import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { compileRegex, fieldByKey, findNumberType, parseCatalog, tenDlcSpec } from '../src/catalog';
import { GB_CATALOG_DATA, US_CATALOG_DATA } from '../src/catalog-fixtures';
import { buildChecklist, describeRules } from '../src/checklist';
import { catalogFacts, COST_FACTS, formatTerm, TIME_FACTS } from '../src/facts';
import type { FieldSpec, NumberTypeEntry } from '../src/types';

const us = parseCatalog(US_CATALOG_DATA);
const gb = parseCatalog(GB_CATALOG_DATA);

const field = (change: Partial<FieldSpec> = {}): FieldSpec => ({ key: 'thing', type: 'TEXT', required: false, regex: null, regexMessage: null, minLength: null, maxLength: null, options: [], fields: [], ...change });
const entry = (change: Partial<NumberTypeEntry> = {}): NumberTypeEntry => ({ type: 'X', capabilities: [], twoWay: false, senderIdRegex: null, fees: [], terms: [], eta: null, compliance: [], documents: [], ...change });

describe('parseCatalog on the bundled catalogs', () => {
  test('US holds one TEN_DLC number type with a brand and a campaign', () => {
    assert.equal(us.channel, 'sms');
    assert.equal(us.country, 'US');
    assert.deepEqual(us.numberTypes.map((type) => type.type), ['TEN_DLC']);
    assert.deepEqual(us.numberTypes[0]?.compliance.map((member) => member.key), ['brand', 'campaign']);
  });

  test('brand and campaign are OBJECT fields with their members', () => {
    const [brand, campaign] = us.numberTypes[0]?.compliance ?? [];
    assert.equal(brand?.type, 'OBJECT');
    assert.equal(brand?.fields.length, 15);
    assert.equal(campaign?.type, 'OBJECT');
    assert.equal(campaign?.fields.length, 12);
  });

  test('a SELECT keeps its options and a LIST of groups keeps its members', () => {
    const campaign = us.numberTypes[0]?.compliance.find((member) => member.key === 'campaign');
    const cases = fieldByKey(campaign?.fields ?? [], 'use_cases');
    assert.equal(cases?.type, 'LIST');
    assert.deepEqual(cases?.fields.map((member) => member.key), ['use_case', 'sample_messages']);
    assert.ok(fieldByKey(cases?.fields ?? [], 'use_case')?.options.includes('CUSTOMER_CARE'));
    assert.equal(fieldByKey(cases?.fields ?? [], 'sample_messages')?.fields.length, 0);
  });

  test('lengths, regexes and required flags are read', () => {
    const brand = us.numberTypes[0]?.compliance[0]?.fields ?? [];
    assert.equal(fieldByKey(brand, 'legal_name')?.maxLength, 100);
    assert.equal(fieldByKey(brand, 'business_name')?.minLength, 3);
    assert.equal(fieldByKey(brand, 'contact_phone')?.regex, '^\\+[1-9]\\d{1,14}$');
    assert.equal(fieldByKey(brand, 'ein_issuing_country')?.required, false);
    assert.equal(fieldByKey(brand, 'legal_name')?.required, true);
  });

  test('US TEN_DLC lists no fees, terms or eta, as a real read did', () => {
    const type = us.numberTypes[0];
    assert.deepEqual([type?.fees, type?.terms, type?.eta], [[], [], null]);
  });

  test('GB holds ALPHANUMERIC with its own fields and documents', () => {
    assert.equal(gb.country, 'GB');
    assert.deepEqual(gb.numberTypes.map((type) => type.type), ['ALPHANUMERIC']);
    const type = gb.numberTypes[0];
    assert.deepEqual(type?.compliance.map((member) => member.key), ['sender_id', 'company_name', 'company_origin_country', 'website', 'companys_scope_of_activity', 'content', 'expected_monthly_volume']);
    assert.deepEqual(type?.capabilities, ['SMS']);
    assert.equal(type?.twoWay, false);
  });

  test('documents are parsed apart from the compliance fields', () => {
    const type = gb.numberTypes[0];
    assert.deepEqual(type?.documents.map((document) => document.key), ['loa_uk', 'mef_registry_screenshot']);
    assert.ok(!type?.compliance.some((member) => member.key === 'documents'));
    const loa = type?.documents[0];
    assert.equal(loa?.required, false);
    assert.equal(loa?.hasTemplate, true);
    assert.deepEqual(loa?.acceptedFormats, ['PDF', 'DOCX', 'JPG', 'PNG']);
    assert.equal(loa?.name, 'LOA_UK');
  });

  test('GB lists an eta of ten days', () => {
    assert.deepEqual(gb.numberTypes[0]?.eta, { name: 'ETA', value: 10, max_value: null, unit: 'DAYS' });
  });
});

describe('parseCatalog on odd input', () => {
  test('null, text and an empty object give an empty catalog', () => {
    for (const data of [null, undefined, 'text', 4, [], {}]) {
      const parsed = parseCatalog(data);
      assert.deepEqual(parsed, { channel: 'sms', country: '', numberTypes: [] });
    }
  });

  test('a country with no number types has an empty list', () => {
    assert.deepEqual(parseCatalog({ channel: 'sms', country: 'FR', number_types: [] }).numberTypes, []);
  });

  test('a number type without a type name is dropped', () => {
    const parsed = parseCatalog({ number_types: [{ capabilities: ['SMS'] }, 'text', null, { type: 'LONG_CODE' }] });
    assert.deepEqual(parsed.numberTypes.map((type) => type.type), ['LONG_CODE']);
  });

  test('a field with nothing set is optional text', () => {
    const parsed = parseCatalog({ number_types: [{ type: 'X', compliance: { thing: {} } }] });
    assert.deepEqual(parsed.numberTypes[0]?.compliance[0], field());
  });

  test('a document without a key is dropped and a name falls back to the key', () => {
    const parsed = parseCatalog({ number_types: [{ type: 'X', compliance: { documents: [{ name: 'No key' }, { key: 'proof' }, 'x'] } }] });
    assert.deepEqual(parsed.numberTypes[0]?.documents, [{ key: 'proof', name: 'proof', description: '', required: false, acceptedFormats: [], hasTemplate: false }]);
  });

  test('options and capabilities keep strings only', () => {
    const parsed = parseCatalog({ number_types: [{ type: 'X', capabilities: ['SMS', 3], compliance: { pick: { type: 'SELECT', options: ['A', 2, 'B'] } } }] });
    assert.deepEqual(parsed.numberTypes[0]?.capabilities, ['SMS']);
    assert.deepEqual(parsed.numberTypes[0]?.compliance[0]?.options, ['A', 'B']);
  });

  test('fees and terms are kept as lists, and anything else becomes an empty list', () => {
    const parsed = parseCatalog({ number_types: [{ type: 'X', fees: [{ name: 'a' }], terms: 'no' }] });
    assert.equal(parsed.numberTypes[0]?.fees.length, 1);
    assert.deepEqual(parsed.numberTypes[0]?.terms, []);
  });
});

describe('findNumberType and tenDlcSpec', () => {
  test('finds a type by name, without regard to case', () => {
    assert.equal(findNumberType(us, 'TEN_DLC')?.type, 'TEN_DLC');
    assert.equal(findNumberType(us, 'ten_dlc')?.type, 'TEN_DLC');
    assert.equal(findNumberType(gb, 'alphanumeric')?.type, 'ALPHANUMERIC');
  });

  test('10DLC is a synonym for TEN_DLC', () => {
    assert.equal(findNumberType(us, '10DLC')?.type, 'TEN_DLC');
    assert.equal(findNumberType(us, '10dlc')?.type, 'TEN_DLC');
  });

  test('a type the country does not list is null', () => {
    assert.equal(findNumberType(gb, '10DLC'), null);
    assert.equal(findNumberType(us, 'TOLL_FREE'), null);
  });

  test('tenDlcSpec returns the brand and campaign members of the US catalog', () => {
    const spec = tenDlcSpec(us);
    assert.ok(spec);
    assert.equal(spec.brand.length, 15);
    assert.equal(spec.campaign.length, 12);
    assert.ok(fieldByKey(spec.campaign, 'volume'));
  });

  test('tenDlcSpec is null for GB and for a TEN_DLC without a brand or a campaign', () => {
    assert.equal(tenDlcSpec(gb), null);
    assert.equal(tenDlcSpec({ channel: 'sms', country: 'US', numberTypes: [entry({ type: 'TEN_DLC', compliance: [field({ key: 'brand', type: 'OBJECT', fields: [field()] })] })] }), null);
    assert.equal(tenDlcSpec({ channel: 'sms', country: 'US', numberTypes: [] }), null);
  });

  test('fieldByKey finds a member or gives undefined', () => {
    assert.equal(fieldByKey([field({ key: 'a' }), field({ key: 'b' })], 'b')?.key, 'b');
    assert.equal(fieldByKey([field({ key: 'a' })], 'z'), undefined);
  });
});

describe('compileRegex', () => {
  test('compiles a pattern', () => {
    assert.ok(compileRegex('^\\d+$')?.test('123'));
    assert.equal(compileRegex('^\\d+$')?.test('12a'), false);
  });

  test('null and empty are no pattern', () => {
    assert.equal(compileRegex(null), null);
    assert.equal(compileRegex(''), null);
  });

  test('a pattern JavaScript cannot compile is ignored', () => {
    assert.equal(compileRegex('('), null);
    assert.equal(compileRegex('[a-'), null);
    assert.equal(compileRegex('(?<name'), null);
  });

  test('every regex of the bundled catalogs compiles', () => {
    const walk = (fields: FieldSpec[]): FieldSpec[] => fields.flatMap((member) => [member, ...walk(member.fields)]);
    for (const catalog of [us, gb]) {
      for (const type of catalog.numberTypes) for (const member of walk(type.compliance)) if (member.regex) assert.ok(compileRegex(member.regex), `${member.key}: ${member.regex}`);
    }
  });
});

describe('buildChecklist for US TEN_DLC', () => {
  const type = findNumberType(us, 'TEN_DLC') as NumberTypeEntry;
  const checklist = buildChecklist('US', type);
  const group = (name: string) => checklist.items.filter((item) => item.group === name).map((item) => item.id);

  test('names the country and type and lists the groups in order', () => {
    assert.equal(checklist.country, 'US');
    assert.equal(checklist.type, 'TEN_DLC');
    assert.deepEqual(checklist.groups, ['Business identity', 'Brand', 'Campaign', 'Messages and consent']);
  });

  test('brand identity fields are grouped as business identity', () => {
    assert.deepEqual(group('Business identity'), ['brand.legal_name', 'brand.tax_id', 'brand.tax_id_type', 'brand.ein_issuing_country', 'brand.entity_type', 'brand.street', 'brand.city', 'brand.state', 'brand.postal_code', 'brand.country']);
  });

  test('the other brand fields are grouped as brand, with the guide items', () => {
    const brand = group('Brand');
    for (const id of ['brand.business_name', 'brand.website', 'brand.contact_name', 'brand.contact_email', 'brand.contact_phone', 'guide.brand_name', 'guide.website_live']) assert.ok(brand.includes(id), id);
  });

  test('consent fields are grouped as messages and consent', () => {
    const consent = group('Messages and consent');
    for (const id of ['campaign.message_flow', 'campaign.opt_in_message', 'campaign.opt_out_message', 'campaign.help_message', 'campaign.opt_in_keywords', 'campaign.privacy_policy_link', 'guide.reply_start', 'guide.reply_stop', 'guide.reply_help']) assert.ok(consent.includes(id), id);
  });

  test('campaign fields are grouped as campaign', () => {
    const campaign = group('Campaign');
    for (const id of ['campaign.description', 'campaign.volume', 'campaign.use_cases.use_case', 'campaign.use_cases.sample_messages', 'guide.volume_tier', 'guide.use_cases']) assert.ok(campaign.includes(id), id);
  });

  test('a LIST of groups is flattened into one item for each member', () => {
    assert.ok(!checklist.items.some((item) => item.id === 'campaign.use_cases'));
    assert.ok(checklist.items.some((item) => item.id === 'campaign.use_cases.use_case'));
  });

  test('required flags follow the catalog', () => {
    const byId = new Map(checklist.items.map((item) => [item.id, item]));
    assert.equal(byId.get('brand.ein_issuing_country')?.required, false);
    assert.equal(byId.get('brand.legal_name')?.required, true);
    assert.equal(byId.get('campaign.volume')?.required, true);
    assert.equal(byId.get('guide.each_client')?.required, false);
    assert.equal(byId.get('guide.reply_stop')?.required, true);
  });

  test('item ids are unique and every item has a title, a detail and a source', () => {
    assert.equal(new Set(checklist.items.map((item) => item.id)).size, checklist.items.length);
    for (const item of checklist.items) assert.ok(item.title && item.detail && item.source, item.id);
  });

  test('catalog items say where the rule comes from', () => {
    assert.ok(checklist.items.filter((item) => item.id.startsWith('brand.') || item.id.startsWith('campaign.')).every((item) => item.source === 'catalog'));
    assert.ok(checklist.items.filter((item) => item.id.startsWith('guide.')).every((item) => item.source !== 'catalog'));
  });

  test('the details of the catalog items restate its rules', () => {
    const byId = new Map(checklist.items.map((item) => [item.id, item]));
    assert.equal(byId.get('brand.legal_name')?.detail, 'Required. At most 100 characters.');
    assert.equal(byId.get('brand.business_name')?.detail, 'Required. 3 to 100 characters.');
    assert.match(byId.get('brand.entity_type')?.detail ?? '', /One of PRIVATE_PROFIT/);
    assert.match(byId.get('brand.contact_phone')?.detail ?? '', /E\.164/);
  });

  test('the US checklist has no documents group', () => {
    assert.deepEqual(group('Documents'), []);
  });
});

describe('buildChecklist for GB', () => {
  const checklist = buildChecklist('GB', findNumberType(gb, 'ALPHANUMERIC') as NumberTypeEntry);

  test('has market answers and documents, and no guide items', () => {
    assert.deepEqual(checklist.groups, ['Documents', 'Market answers']);
    assert.ok(!checklist.items.some((item) => item.id.startsWith('guide.')));
  });

  test('each compliance member is an answer item', () => {
    assert.deepEqual(checklist.items.filter((item) => item.group === 'Market answers').map((item) => item.id), ['answer.sender_id', 'answer.company_name', 'answer.company_origin_country', 'answer.website', 'answer.companys_scope_of_activity', 'answer.content', 'answer.expected_monthly_volume']);
  });

  test('documents are listed after the answers with their required flag and formats', () => {
    const documents = checklist.items.filter((item) => item.group === 'Documents');
    assert.deepEqual(documents.map((item) => item.id), ['document.loa_uk', 'document.mef_registry_screenshot']);
    assert.ok(documents.every((item) => item.required === false));
    assert.match(documents[0]?.detail ?? '', /Accepted formats: PDF, DOCX, JPG, PNG\.$/);
    assert.equal(checklist.items.at(-1)?.group, 'Documents');
  });

  test('a document description is cut at its first line', () => {
    assert.doesNotMatch(checklist.items.find((item) => item.id === 'document.loa_uk')?.detail ?? '', /\n/);
  });

  test('a required document is marked required', () => {
    const doc = buildChecklist('XX', entry({ documents: [{ key: 'id', name: 'Proof', description: 'A scan.', required: true, acceptedFormats: [], hasTemplate: false }] }));
    assert.deepEqual(doc.items, [{ id: 'document.id', group: 'Documents', title: 'Proof', detail: 'A scan.', required: true, source: 'catalog' }]);
  });
});

describe('describeRules', () => {
  test('required and optional', () => {
    assert.equal(describeRules(field({ required: true })), 'Required.');
    assert.equal(describeRules(field()), 'Optional.');
  });

  test('length rules in words', () => {
    assert.equal(describeRules(field({ minLength: 2, maxLength: 9 })), 'Optional. 2 to 9 characters.');
    assert.equal(describeRules(field({ minLength: 2 })), 'Optional. At least 2 characters.');
    assert.equal(describeRules(field({ maxLength: 9 })), 'Optional. At most 9 characters.');
  });

  test('options, the regex message and the types that explain themselves', () => {
    assert.equal(describeRules(field({ required: true, options: ['A', 'B'] })), 'Required. One of A, B.');
    assert.equal(describeRules(field({ regexMessage: 'Digits only.' })), 'Optional. Digits only.');
    assert.equal(describeRules(field({ type: 'EMAIL' })), 'Optional. An email address.');
    assert.match(describeRules(field({ type: 'PHONE' })), /E\.164/);
    assert.match(describeRules(field({ type: 'URL' })), /http:\/\/ or https:\/\//);
    assert.equal(describeRules(field({ type: 'NUMBER' })), 'Optional. A number.');
  });

  test('the regex message wins over the type sentence', () => {
    assert.equal(describeRules(field({ type: 'EMAIL', regexMessage: 'Use a work address.' })), 'Optional. Use a work address.');
  });
});

describe('formatTerm and catalogFacts', () => {
  test('formatTerm writes a value with its unit', () => {
    assert.equal(formatTerm({ value: 10, unit: 'DAYS' }), '10 days');
    assert.equal(formatTerm({ value: 1, unit: 'DAYS' }), '1 day');
    assert.equal(formatTerm({ value: 2, unit: 'MONTHS' }), '2 months');
    assert.equal(formatTerm({ value: 6, unit: 'HOURS' }), '6 hours');
    assert.equal(formatTerm({ value: 1, unit: 'WEEKS' }), '1 week');
  });

  test('formatTerm writes a range and a unit it has no word for', () => {
    assert.equal(formatTerm({ value: 3, max_value: 7, unit: 'DAYS' }), '3 to 7 days');
    assert.equal(formatTerm({ value: 2, unit: 'YEAR' }), '2 years');
  });

  test('formatTerm gives null without a value', () => {
    assert.equal(formatTerm({ unit: 'DAYS' }), null);
    assert.equal(formatTerm({ value: null, unit: 'DAYS' }), null);
  });

  test('catalogFacts for GB gives the eta, for US and null nothing', () => {
    assert.deepEqual(catalogFacts(findNumberType(gb, 'ALPHANUMERIC')), { eta: '10 days to go live', fees: [], terms: [] });
    assert.deepEqual(catalogFacts(findNumberType(us, 'TEN_DLC')), { eta: null, fees: [], terms: [] });
    assert.deepEqual(catalogFacts(null), { eta: null, fees: [], terms: [] });
  });

  test('catalogFacts writes fees and terms', () => {
    const facts = catalogFacts(
      entry({
        eta: { value: 3, max_value: 5, unit: 'DAYS' },
        fees: [
          { name: 'Setup', amount: 5, period: 'ONETIME' },
          { name: 'Rental', amount: 2, period: 'MONTHS', interval: 1 },
          { name: 'Check', amount: 1, period: 'MONTHS', interval: 3 },
          {},
        ],
        terms: [{ name: 'Minimum', value: 3, unit: 'MONTHS' }, { name: 'Nothing' }],
      }),
    );
    assert.equal(facts.eta, '3 to 5 days to go live');
    assert.deepEqual(facts.fees, ['Setup: 5 USD once', 'Rental: 2 USD every 1 month', 'Check: 1 USD every 3 months', 'Fee: 0 USD']);
    assert.deepEqual(facts.terms, ['Minimum: 3 months']);
  });

  test('the docs facts name a source page of the Sent docs', () => {
    assert.ok(TIME_FACTS.length > 0 && COST_FACTS.length > 0);
    for (const fact of [...TIME_FACTS, ...COST_FACTS]) {
      assert.ok(fact.text && fact.source);
      assert.match(fact.url, /^https:\/\/docs\.sent\.dm\//);
    }
  });
});
