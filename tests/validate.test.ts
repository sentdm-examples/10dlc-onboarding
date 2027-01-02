import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { DEFAULT_SPEC, DERIVED_USE_CASES, hasErrors, type Issue, issuesFor, MAX_SAMPLES, MAX_USE_CASES, STANDARD_TIER_FROM, campaignTier, tierOf, validateBrand, validateCampaign, volumeOf } from '../src/validate';
import { sampleDraft } from '../src/wizard';

const draft = () => structuredClone(sampleDraft());
const brand = (change: Record<string, string> = {}) => ({ ...draft().brand, ...change });
const campaign = (change: Record<string, unknown> = {}) => ({ ...draft().campaign, ...change });
const NAME = 'Juniper Home Services';
const find = (issues: readonly Issue[], code: string, path?: string): Issue | undefined => issues.find((entry) => entry.code === code && (path === undefined || entry.path === path));
const codes = (issues: readonly Issue[]): string[] => issues.map((entry) => `${entry.path}:${entry.code}`);
const sample = (use_case: string, ...messages: string[]) => ({ use_case, sample_messages: messages });
const text = (length: number): string => 'a'.repeat(length);

describe('the sample draft', () => {
  test('passes with no error and no warning, brand and campaign', () => {
    const { brand: b, campaign: c } = draft();
    const one = validateBrand(b);
    const two = validateCampaign(c, DEFAULT_SPEC, { brandName: b.business_name });
    assert.deepEqual(one.issues, []);
    assert.deepEqual(two.issues, []);
    assert.equal(one.ok && two.ok, true);
  });

  test('also passes without a brand name for the context', () => {
    assert.deepEqual(validateCampaign(draft().campaign).issues, []);
  });

  test('uses only the fictional contact number', () => {
    assert.match(draft().brand.contact_phone as string, /^\+1212555\d{4}$/);
  });
});

describe('validateBrand, rules of the catalog', () => {
  const required = ['legal_name', 'business_name', 'tax_id', 'tax_id_type', 'entity_type', 'street', 'city', 'state', 'postal_code', 'country', 'website', 'contact_name', 'contact_email', 'contact_phone'];
  for (const key of required) {
    test(`${key} is required`, () => {
      const result = validateBrand(brand({ [key]: '' }));
      const found = find(result.issues, 'required', `brand.${key}`);
      assert.ok(found, key);
      assert.equal(found.severity, 'error');
      assert.equal(found.source, 'catalog');
      assert.equal(result.ok, false);
    });
  }

  test('a value of spaces counts as missing', () => {
    assert.ok(find(validateBrand(brand({ city: '   ' })).issues, 'required', 'brand.city'));
  });

  test('a missing key counts as missing', () => {
    const { street: _street, ...rest } = brand();
    assert.ok(find(validateBrand(rest).issues, 'required', 'brand.street'));
  });

  test('ein_issuing_country is optional', () => {
    assert.deepEqual(validateBrand(brand({ ein_issuing_country: '' })).issues, []);
  });

  test('legal_name has at most 100 characters', () => {
    assert.equal(find(validateBrand(brand({ legal_name: text(100) })).issues, 'too_long'), undefined);
    const over = find(validateBrand(brand({ legal_name: text(101) })).issues, 'too_long', 'brand.legal_name');
    assert.ok(over);
    assert.match(over.message, /101 characters/);
    assert.match(over.message, /at most 100/);
  });

  test('business_name has 3 to 100 characters', () => {
    assert.ok(find(validateBrand(brand({ business_name: 'ab' })).issues, 'too_short', 'brand.business_name'));
    assert.equal(find(validateBrand(brand({ business_name: 'abc' })).issues, 'too_short'), undefined);
    assert.ok(find(validateBrand(brand({ business_name: text(101) })).issues, 'too_long', 'brand.business_name'));
  });

  test('tax_id has 2 to 50 characters and a pattern', () => {
    assert.ok(find(validateBrand(brand({ tax_id: '1' })).issues, 'too_short', 'brand.tax_id'));
    assert.ok(find(validateBrand(brand({ tax_id: '12#3456789' })).issues, 'format', 'brand.tax_id'));
    assert.deepEqual(find(validateBrand(brand({ tax_id: '123456789' })).issues, 'format'), undefined);
  });

  test('a format error without a catalog message gets a generic one and a hint', () => {
    const found = find(validateBrand(brand({ tax_id: '12#3456789' })).issues, 'format');
    assert.ok(found);
    assert.match(found.message, /tax id is not in the format Sent accepts/);
    assert.match(found.fix, /Match the pattern/);
  });

  test('entity_type must be one of the options and the fix lists them', () => {
    const found = find(validateBrand(brand({ entity_type: 'CLUB' })).issues, 'option', 'brand.entity_type');
    assert.ok(found);
    for (const option of ['PRIVATE_PROFIT', 'PUBLIC_PROFIT', 'NON_PROFIT', 'SOLE_PROPRIETOR', 'GOVERNMENT']) assert.ok(found.fix.includes(option), option);
  });

  test('every option of entity_type passes', () => {
    for (const option of ['PRIVATE_PROFIT', 'PUBLIC_PROFIT', 'NON_PROFIT', 'SOLE_PROPRIETOR', 'GOVERNMENT']) assert.equal(validateBrand(brand({ entity_type: option })).ok, true, option);
  });

  test('postal_code has at most 10 characters', () => {
    assert.ok(find(validateBrand(brand({ postal_code: '12345678901' })).issues, 'too_long', 'brand.postal_code'));
  });

  test('street, city and state have at most 100 characters', () => {
    for (const key of ['street', 'city', 'state', 'contact_name']) assert.ok(find(validateBrand(brand({ [key]: text(101) })).issues, 'too_long', `brand.${key}`), key);
  });

  describe('website', () => {
    for (const bad of ['juniper.example.com', 'ftp://juniper.example.com', 'http://', 'https://a b.example.com', 'www.example.com']) {
      test(`refuses ${bad}`, () => {
        const found = find(validateBrand(brand({ website: bad })).issues, 'format', 'brand.website');
        assert.ok(found, bad);
        assert.match(found.fix, /http:\/\/ or https:\/\//);
      });
    }
    for (const good of ['https://juniper.example.com', 'http://juniper.example.com/path?q=1', 'HTTPS://JUNIPER.EXAMPLE.COM', 'https://juniper.example.com/#top']) {
      test(`accepts ${good}`, () => {
        assert.equal(find(validateBrand(brand({ website: good })).issues, 'format'), undefined, good);
      });
    }
    test('has at most 100 characters', () => {
      assert.ok(find(validateBrand(brand({ website: `https://${text(95)}.com` })).issues, 'too_long', 'brand.website'));
    });
  });

  describe('contact_email', () => {
    for (const bad of ['dana', 'dana@', '@example.com', 'dana@example', 'dana@@example.com', 'da na@example.com', 'dana@example.c.']) {
      test(`refuses ${bad}`, () => {
        const found = find(validateBrand(brand({ contact_email: bad })).issues, 'format', 'brand.contact_email');
        assert.ok(found, bad);
        assert.match(found.fix, /name@example\.com/);
      });
    }
    test('accepts a plain address', () => {
      assert.equal(find(validateBrand(brand({ contact_email: 'dana@juniper-home.example.com' })).issues, 'format'), undefined);
    });
  });

  describe('contact_phone is E.164', () => {
    for (const bad of ['2125550142', '+012555', '+1 212 555 0142', '(212) 555-0142', '+', '+1212555014212345678', '+1212-555-0142']) {
      test(`refuses ${bad}`, () => {
        const found = find(validateBrand(brand({ contact_phone: bad })).issues, 'format', 'brand.contact_phone');
        assert.ok(found, bad);
        assert.match(found.fix, /E\.164/);
        assert.match(found.fix, /\+12125550142/);
      });
    }
    for (const good of ['+12125550142', '+12125550199', '+12']) {
      test(`accepts ${good}`, () => {
        assert.equal(find(validateBrand(brand({ contact_phone: good })).issues, 'format'), undefined, good);
      });
    }
  });

  test('values are trimmed before they are checked', () => {
    assert.equal(validateBrand(brand({ contact_phone: ' +12125550142 ', website: ' https://juniper.example.com ' })).ok, true);
  });

  test('an empty brand has an error for each required field and nothing else', () => {
    const result = validateBrand({});
    assert.equal(result.errors.length, required.length);
    assert.deepEqual(result.warnings, []);
  });

  test('a result lists issues, errors and warnings apart', () => {
    const result = validateBrand(brand({ legal_name: 'Juniper Home Services LLC', business_name: 'Juniper Home Services LLC', city: '' }));
    assert.equal(result.issues.length, result.errors.length + result.warnings.length);
    assert.ok(result.errors.every((entry) => entry.severity === 'error'));
    assert.ok(result.warnings.every((entry) => entry.severity === 'warning'));
  });
});

describe('validateBrand, warnings', () => {
  test('brand_name_is_legal_name when the brand name is the legal name with a suffix', () => {
    const result = validateBrand(brand({ business_name: 'Juniper Home Services LLC' }));
    const found = find(result.issues, 'brand_name_is_legal_name', 'brand.business_name');
    assert.ok(found);
    assert.equal(found.severity, 'warning');
    assert.equal(result.ok, true);
  });

  test('the comparison ignores case and covers other suffixes', () => {
    for (const suffix of ['Inc', 'Inc.', 'Corp', 'Ltd', 'Corporation', 'Limited', 'Incorporated']) {
      const name = `Maple Street Dental ${suffix}`;
      assert.ok(find(validateBrand(brand({ legal_name: name, business_name: name.toUpperCase() })).issues, 'brand_name_is_legal_name'), suffix);
    }
  });

  test('no warning when the names differ or the legal name has no suffix', () => {
    assert.equal(find(validateBrand(brand()).issues, 'brand_name_is_legal_name'), undefined);
    assert.equal(find(validateBrand(brand({ legal_name: 'Maple Street Dental', business_name: 'Maple Street Dental' })).issues, 'brand_name_is_legal_name'), undefined);
  });

  test('ein_digits when a us_ein tax id has not nine digits', () => {
    assert.ok(find(validateBrand(brand({ tax_id: '12-345678' })).issues, 'ein_digits', 'brand.tax_id'));
    assert.ok(find(validateBrand(brand({ tax_id: '12-34567890' })).issues, 'ein_digits'));
  });

  test('no ein_digits warning for nine digits, however they are written', () => {
    for (const id of ['12-3456789', '123456789', '12 3456789']) assert.equal(find(validateBrand(brand({ tax_id: id })).issues, 'ein_digits'), undefined, id);
  });

  test('no ein_digits warning for another tax id type', () => {
    assert.equal(find(validateBrand(brand({ tax_id: '12-345', tax_id_type: 'gb_crn' })).issues, 'ein_digits'), undefined);
  });
});

describe('validateCampaign, rules of the catalog', () => {
  const required = ['description', 'message_flow', 'opt_in_message', 'opt_out_message', 'help_message', 'opt_in_keywords', 'opt_out_keywords', 'help_keywords', 'privacy_policy_link', 'terms_and_conditions_link'];
  for (const key of required) {
    test(`${key} is required`, () => {
      const found = find(validateCampaign(campaign({ [key]: '' })).issues, 'required', `campaign.${key}`);
      assert.ok(found, key);
      assert.equal(found.severity, 'error');
    });
  }

  test('description needs 40 characters', () => {
    assert.ok(find(validateCampaign(campaign({ description: text(39) })).issues, 'too_short', 'campaign.description'));
    assert.equal(find(validateCampaign(campaign({ description: text(40) })).issues, 'too_short'), undefined);
  });

  test('message_flow needs 40 characters and has at most 4096', () => {
    assert.ok(find(validateCampaign(campaign({ message_flow: text(39) })).issues, 'too_short', 'campaign.message_flow'));
    assert.ok(find(validateCampaign(campaign({ message_flow: text(4097) })).issues, 'too_long', 'campaign.message_flow'));
    assert.equal(find(validateCampaign(campaign({ message_flow: text(4096) })).issues, 'too_long'), undefined);
  });

  test('the three autoresponses need 20 characters and have at most 1024', () => {
    for (const key of ['opt_in_message', 'opt_out_message', 'help_message']) {
      assert.ok(find(validateCampaign(campaign({ [key]: text(19) })).issues, 'too_short', `campaign.${key}`), key);
      assert.ok(find(validateCampaign(campaign({ [key]: text(1025) })).issues, 'too_long', `campaign.${key}`), key);
    }
  });

  test('both links must be http or https addresses', () => {
    for (const key of ['privacy_policy_link', 'terms_and_conditions_link']) {
      assert.ok(find(validateCampaign(campaign({ [key]: 'juniper.example.com/privacy' })).issues, 'format', `campaign.${key}`), key);
      assert.equal(find(validateCampaign(campaign({ [key]: 'https://juniper.example.com/x' })).issues, 'format'), undefined, key);
    }
  });

  test('an empty campaign has errors for the fields, the use case and the volume', () => {
    const result = validateCampaign({});
    const paths = result.errors.map((entry) => entry.path);
    for (const key of required) assert.ok(paths.includes(`campaign.${key}`), key);
    assert.ok(paths.includes('campaign.use_cases'));
    assert.ok(paths.includes('campaign.volume'));
    assert.deepEqual(result.warnings, []);
  });
});

describe('validateCampaign, volume and tiers', () => {
  test('volume is required', () => {
    const found = find(validateCampaign(campaign({ volume: '' })).issues, 'required', 'campaign.volume');
    assert.ok(found);
    assert.equal(found.source, '10dlc-campaigns-api');
  });

  for (const bad of ['abc', '12.5', '-5', '0', '1e3', '1,000', '0000', '1234567890123456']) {
    test(`volume ${JSON.stringify(bad)} is not a positive whole number`, () => {
      assert.ok(find(validateCampaign(campaign({ volume: bad })).issues, 'volume_format', 'campaign.volume'), bad);
    });
  }

  test('volume may be given as a number and is read as a string', () => {
    assert.equal(validateCampaign(campaign({ volume: 1500 })).ok, true);
  });

  test('volume with spaces around it is accepted', () => {
    assert.equal(find(validateCampaign(campaign({ volume: ' 1500 ' })).issues, 'volume_format'), undefined);
  });

  test('volumeOf reads digits only and rejects zero and huge values', () => {
    assert.equal(volumeOf('1500'), 1500);
    assert.equal(volumeOf(1500), 1500);
    assert.equal(volumeOf(' 25 '), 25);
    assert.equal(volumeOf('0'), null);
    assert.equal(volumeOf(''), null);
    assert.equal(volumeOf(undefined), null);
    assert.equal(volumeOf('1.5'), null);
    assert.equal(volumeOf('999999999999999'), 999_999_999_999_999);
    assert.equal(volumeOf('9999999999999999'), null);
  });

  test('tierOf puts 1999 in low and 2000 in standard', () => {
    assert.equal(STANDARD_TIER_FROM, 2000);
    assert.equal(tierOf(1), 'low');
    assert.equal(tierOf(1999), 'low');
    assert.equal(tierOf(2000), 'standard');
    assert.equal(tierOf(250000), 'standard');
  });

  test('campaignTier reads the draft and gives null for a bad volume', () => {
    assert.equal(campaignTier({ volume: '1999' }), 'low');
    assert.equal(campaignTier({ volume: '2000' }), 'standard');
    assert.equal(campaignTier({ volume: 2000 }), 'standard');
    assert.equal(campaignTier({ volume: 'many' }), null);
    assert.equal(campaignTier({}), null);
  });

  test('a standard campaign with two use cases and two samples passes', () => {
    const result = validateCampaign(campaign({ volume: '2000' }));
    assert.equal(result.ok, true);
  });

  test('a standard campaign with one use case needs two sample messages', () => {
    const one = campaign({ volume: '2000', use_cases: [sample('CUSTOMER_CARE', `${NAME}: hello there, we received your request. Reply STOP to opt out.`)] });
    assert.ok(find(validateCampaign(one).issues, 'standard_samples', 'campaign.use_cases'));
    const two = campaign({ volume: '2000', use_cases: [sample('CUSTOMER_CARE', `${NAME}: hello there, we received your request. Reply STOP to opt out.`, `${NAME}: your ticket was closed today. Reply STOP to opt out.`)] });
    assert.equal(find(validateCampaign(two).issues, 'standard_samples'), undefined);
  });

  test('a low volume campaign with one use case and one sample passes', () => {
    const one = campaign({ volume: '1999', use_cases: [sample('CUSTOMER_CARE', `${NAME}: hello there, we received your request. Reply STOP to opt out.`)] });
    assert.equal(find(validateCampaign(one).issues, 'standard_samples'), undefined);
  });
});

describe('validateCampaign, use cases and samples', () => {
  const ok = `${NAME}: your visit is tomorrow at nine. Reply STOP to opt out.`;

  test('no use case is an error', () => {
    assert.ok(find(validateCampaign(campaign({ use_cases: [] })).issues, 'required', 'campaign.use_cases'));
  });

  test('one to five use cases are accepted and six are not', () => {
    const names = ['MARKETING', 'ACCOUNT_NOTIFICATION', 'CUSTOMER_CARE', 'FRAUD_ALERT', '2FA', 'DELIVERY_NOTIFICATION'];
    assert.equal(MAX_USE_CASES, 5);
    const five = campaign({ use_cases: names.slice(0, 5).map((name) => sample(name, ok)) });
    assert.equal(find(validateCampaign(five).issues, 'too_many_use_cases'), undefined);
    const six = campaign({ use_cases: names.map((name) => sample(name, ok)) });
    assert.ok(find(validateCampaign(six).issues, 'too_many_use_cases', 'campaign.use_cases'));
  });

  test('six samples across the campaign are over the limit of five', () => {
    assert.equal(MAX_SAMPLES, 5);
    const six = campaign({ use_cases: [sample('CUSTOMER_CARE', ok, ok, ok), sample('MARKETING', ok, ok, ok)] });
    assert.ok(find(validateCampaign(six).issues, 'too_many_samples'));
    const five = campaign({ use_cases: [sample('CUSTOMER_CARE', ok, ok, ok), sample('MARKETING', ok, ok)] });
    assert.equal(find(validateCampaign(five).issues, 'too_many_samples'), undefined);
  });

  for (const derived of DERIVED_USE_CASES) {
    test(`${derived} cannot be chosen`, () => {
      const found = find(validateCampaign(campaign({ use_cases: [sample(derived, ok)] })).issues, 'derived_use_case', 'campaign.use_cases[0].use_case');
      assert.ok(found, derived);
      assert.match(found.message, /derives it/);
    });
  }

  test('an unknown use case is refused with the options', () => {
    const found = find(validateCampaign(campaign({ use_cases: [sample('BOGUS', ok)] })).issues, 'option', 'campaign.use_cases[0].use_case');
    assert.ok(found);
    assert.match(found.fix, /CUSTOMER_CARE/);
  });

  test('an empty use case is required', () => {
    assert.ok(find(validateCampaign(campaign({ use_cases: [sample('', ok)] })).issues, 'required', 'campaign.use_cases[0].use_case'));
  });

  test('every use case of the catalog passes alone', () => {
    for (const name of ['MARKETING', 'ACCOUNT_NOTIFICATION', 'CUSTOMER_CARE', 'FRAUD_ALERT', '2FA', 'DELIVERY_NOTIFICATION', 'SECURITY_ALERT', 'HIGHER_EDUCATION', 'POLLING_VOTING', 'PUBLIC_SERVICE_ANNOUNCEMENT']) {
      const result = validateCampaign(campaign({ use_cases: [sample(name, ok)] }));
      assert.equal(find(result.issues, 'option'), undefined, name);
    }
  });

  test('a use case without a sample message has an error at its path', () => {
    const result = validateCampaign(campaign({ use_cases: [sample('CUSTOMER_CARE', ok), sample('MARKETING', '  ')] }));
    assert.ok(find(result.issues, 'no_samples', 'campaign.use_cases[1].sample_messages'));
    assert.equal(find(result.issues, 'no_samples', 'campaign.use_cases[0].sample_messages'), undefined);
  });

  test('a sample message needs 20 characters and at most 1024', () => {
    assert.ok(find(validateCampaign(campaign({ use_cases: [sample('CUSTOMER_CARE', 'Too short.')] })).issues, 'too_short', 'campaign.use_cases[0].sample_messages[0]'));
    assert.ok(find(validateCampaign(campaign({ use_cases: [sample('CUSTOMER_CARE', ok, text(1025))] })).issues, 'too_long', 'campaign.use_cases[0].sample_messages[1]'));
  });

  test('M2M alone at standard volume with two samples passes', () => {
    const result = validateCampaign(campaign({ volume: '2000', use_cases: [sample('M2M', ok, `${NAME}: meter reading received. Reply STOP to opt out.`)] }));
    assert.equal(find(result.issues, 'm2m_alone'), undefined);
    assert.equal(find(result.issues, 'm2m_standard'), undefined);
    assert.equal(result.ok, true);
  });

  test('M2M with another use case is an error', () => {
    const result = validateCampaign(campaign({ volume: '5000', use_cases: [sample('M2M', ok), sample('CUSTOMER_CARE', ok)] }));
    assert.ok(find(result.issues, 'm2m_alone', 'campaign.use_cases'));
  });

  test('M2M at low volume is an error on the use case', () => {
    const result = validateCampaign(campaign({ volume: '1999', use_cases: [sample('M2M', ok)] }));
    assert.ok(find(result.issues, 'm2m_standard', 'campaign.use_cases[0].use_case'));
    assert.equal(find(result.issues, 'm2m_standard', 'campaign.volume'), undefined);
    assert.equal(find(validateCampaign(campaign({ volume: '2000', use_cases: [sample('M2M', ok, `${ok} Again.`)] })).issues, 'm2m_standard'), undefined);
  });

  test('M2M with a bad volume does not add a tier error', () => {
    const result = validateCampaign(campaign({ volume: 'many', use_cases: [sample('M2M', ok)] }));
    assert.equal(find(result.issues, 'm2m_standard'), undefined);
    assert.ok(find(result.issues, 'volume_format'));
  });
});

describe('validateCampaign, keywords', () => {
  test('an empty entry in a list is an error', () => {
    const found = find(validateCampaign(campaign({ opt_in_keywords: 'START,,YES' })).issues, 'keywords_format', 'campaign.opt_in_keywords');
    assert.ok(found);
    assert.equal(found.severity, 'error');
  });

  test('a trailing comma is an empty entry', () => {
    assert.ok(find(validateCampaign(campaign({ help_keywords: 'HELP,' })).issues, 'keywords_format', 'campaign.help_keywords'));
  });

  test('spaces around the words are fine and the check ignores case', () => {
    const result = validateCampaign(campaign({ opt_in_keywords: ' start , yes ', opt_out_keywords: 'stop, cancel', help_keywords: 'help' }));
    assert.deepEqual(result.issues, []);
  });

  test('keyword_missing for each list without its own word', () => {
    const result = validateCampaign(campaign({ opt_in_keywords: 'YES', opt_out_keywords: 'CANCEL', help_keywords: 'INFO' }));
    for (const key of ['opt_in_keywords', 'opt_out_keywords', 'help_keywords']) {
      const found = find(result.issues, 'keyword_missing', `campaign.${key}`);
      assert.ok(found, key);
      assert.equal(found.severity, 'warning');
    }
    assert.match(find(result.issues, 'keyword_missing', 'campaign.opt_out_keywords')?.message ?? '', /STOP/);
    assert.match(find(result.issues, 'keyword_missing', 'campaign.help_keywords')?.message ?? '', /HELP/);
    assert.match(find(result.issues, 'keyword_missing', 'campaign.opt_in_keywords')?.message ?? '', /START/);
  });

  test('keyword_overlap when a word starts and ends messages', () => {
    const found = find(validateCampaign(campaign({ opt_in_keywords: 'START,STOP' })).issues, 'keyword_overlap', 'campaign.opt_out_keywords');
    assert.ok(found);
    assert.match(found.message, /STOP/);
    assert.equal(found.severity, 'warning');
  });

  test('keyword_overlap names several words', () => {
    const found = find(validateCampaign(campaign({ opt_in_keywords: 'START,STOP,CANCEL' })).issues, 'keyword_overlap');
    assert.match(found?.message ?? '', /STOP or CANCEL/);
  });

  test('no overlap warning for separate lists', () => {
    assert.equal(find(validateCampaign(campaign()).issues, 'keyword_overlap'), undefined);
  });
});

describe('validateCampaign, warnings about wording', () => {
  test('opt_in_elements names every missing element', () => {
    const result = validateCampaign(campaign({ opt_in_message: 'Welcome aboard to the list, thanks for joining us.' }), DEFAULT_SPEC, { brandName: NAME });
    const found = find(result.issues, 'opt_in_elements', 'campaign.opt_in_message');
    assert.ok(found);
    assert.equal(found.severity, 'warning');
    for (const part of [NAME, 'HELP', 'STOP', 'data rates', 'frequency']) assert.ok(found.message.includes(part), part);
    assert.equal(result.ok, true);
  });

  test('opt_in_elements is quiet when all five are there, and accepts the spelled out forms', () => {
    const message = `${NAME}: you will get texts. Message frequency may vary. Message and data rates may apply. Reply HELP for help or STOP to opt out.`;
    assert.equal(find(validateCampaign(campaign({ opt_in_message: message }), DEFAULT_SPEC, { brandName: NAME }).issues, 'opt_in_elements'), undefined);
  });

  test('opt_in_elements asks for the brand name only when the brand is known', () => {
    const message = 'Thanks, you are subscribed. Msg frequency may vary. Msg & data rates may apply. Reply HELP for help, STOP to opt out.';
    assert.equal(find(validateCampaign(campaign({ opt_in_message: message })).issues, 'opt_in_elements'), undefined);
    assert.ok(find(validateCampaign(campaign({ opt_in_message: message }), DEFAULT_SPEC, { brandName: NAME }).issues, 'opt_in_elements'));
  });

  test('opt_out_elements for a missing brand, unsubscription and promise', () => {
    const result = validateCampaign(campaign({ opt_out_message: 'Okay, thanks for being with us today.' }), DEFAULT_SPEC, { brandName: NAME });
    const found = find(result.issues, 'opt_out_elements', 'campaign.opt_out_message');
    assert.ok(found);
    assert.match(found.message, /unsubscribed/);
    assert.match(found.message, /no more messages/);
    assert.match(found.message, new RegExp(NAME));
  });

  test('opt_out_elements is quiet for a complete reply', () => {
    assert.equal(find(validateCampaign(campaign(), DEFAULT_SPEC, { brandName: NAME }).issues, 'opt_out_elements'), undefined);
  });

  test('help_elements needs the brand and a way to reach support', () => {
    const result = validateCampaign(campaign({ help_message: 'We are glad to help you with anything you need.' }), DEFAULT_SPEC, { brandName: NAME });
    const found = find(result.issues, 'help_elements', 'campaign.help_message');
    assert.ok(found);
    assert.match(found.message, /email, a toll free number or a URL/);
  });

  test('help_elements accepts an email, a URL or a number', () => {
    for (const contact of ['email help@juniper.example.com', 'visit https://juniper.example.com/help', 'call +1 800 555 0142']) {
      const message = `${NAME}: for help, ${contact} any time.`;
      assert.equal(find(validateCampaign(campaign({ help_message: message }), DEFAULT_SPEC, { brandName: NAME }).issues, 'help_elements'), undefined, contact);
    }
  });

  test('sample_elements names the brand and the opt out words, at the path of the sample', () => {
    const result = validateCampaign(campaign({ use_cases: [sample('CUSTOMER_CARE', 'Your visit is tomorrow at nine in the morning.')] }), DEFAULT_SPEC, { brandName: NAME });
    const found = find(result.issues, 'sample_elements', 'campaign.use_cases[0].sample_messages[0]');
    assert.ok(found);
    assert.match(found.message, /brand name/);
    assert.match(found.message, /Reply STOP/);
  });

  test('sample_elements without a brand name asks for STOP only', () => {
    const result = validateCampaign(campaign({ use_cases: [sample('CUSTOMER_CARE', 'Your visit is tomorrow at nine in the morning.')] }));
    const found = find(result.issues, 'sample_elements');
    assert.ok(found);
    assert.doesNotMatch(found.message, /brand name/);
  });

  test('sample_elements checks every sample', () => {
    const good = `${NAME}: your visit is tomorrow. Reply STOP to opt out.`;
    const bad = 'Your visit is tomorrow at nine, see you then.';
    const result = validateCampaign(campaign({ use_cases: [sample('CUSTOMER_CARE', good, bad), sample('MARKETING', bad)] }), DEFAULT_SPEC, { brandName: NAME });
    assert.deepEqual(
      result.issues.filter((entry) => entry.code === 'sample_elements').map((entry) => entry.path),
      ['campaign.use_cases[0].sample_messages[1]', 'campaign.use_cases[1].sample_messages[0]'],
    );
  });

  test('the brand name check ignores case', () => {
    const lower = `${NAME.toLowerCase()}: your visit is tomorrow. Reply STOP to opt out.`;
    assert.equal(find(validateCampaign(campaign({ use_cases: [sample('CUSTOMER_CARE', lower)] }), DEFAULT_SPEC, { brandName: NAME }).issues, 'sample_elements'), undefined);
  });
});

describe('validateCampaign, consent narrative', () => {
  const long = (extra: string): string => `Customers agree to texts when they book a visit with us. ${extra} Consent is not a condition of purchase, and customers can decline at any time.`;

  test('flow_vague for a short narrative', () => {
    const found = find(validateCampaign(campaign({ message_flow: 'People opt in on our website form. It is optional.' })).issues, 'flow_vague', 'campaign.message_flow');
    assert.ok(found);
    assert.equal(found.severity, 'warning');
  });

  test('flow_vague is quiet from 120 characters', () => {
    assert.ok(find(validateCampaign(campaign({ message_flow: text(119) })).issues, 'flow_vague'));
    assert.equal(find(validateCampaign(campaign({ message_flow: text(120) })).issues, 'flow_vague'), undefined);
  });

  test('flow_unchecked for a web flow that does not say the box starts unchecked', () => {
    const flow = long('The checkbox is on the booking form of our website next to the phone field.').replace('optional', '');
    assert.ok(find(validateCampaign(campaign({ message_flow: flow })).issues, 'flow_unchecked', 'campaign.message_flow'));
  });

  test('flow_unchecked is quiet when the box is unchecked', () => {
    const flow = long('The checkbox on the booking form of our website is unchecked by default.');
    assert.equal(find(validateCampaign(campaign({ message_flow: flow })).issues, 'flow_unchecked'), undefined);
  });

  test('flow_unchecked is not asked of a flow that is not on the web', () => {
    const flow = 'Customers say yes to texts when they speak to our front desk, and the person who answers writes the answer in the record. Consent is not a condition of purchase.';
    assert.equal(find(validateCampaign(campaign({ message_flow: flow })).issues, 'flow_unchecked'), undefined);
  });

  test('flow_condition when the narrative does not say consent is not a condition', () => {
    const flow = `Customers agree to texts when they book a visit on our website form. The box is unchecked by default. ${text(30)}`;
    const found = find(validateCampaign(campaign({ message_flow: flow })).issues, 'flow_condition', 'campaign.message_flow');
    assert.ok(found);
    assert.match(found.message, /condition of purchase/);
  });

  test('flow_condition accepts "not required", "optional" and "condition of"', () => {
    for (const phrase of ['Consent is not required to buy.', 'Texting is optional.', 'This is not a condition of purchase.']) {
      const flow = `Customers agree to texts when they book a visit on our website. The box is unchecked by default. ${phrase} ${text(40)}`;
      assert.equal(find(validateCampaign(campaign({ message_flow: flow })).issues, 'flow_condition'), undefined, phrase);
    }
  });
  

  test('flow_condition when consent is stated to be a condition of purchase', () => {
  const flow = `Customers agree to texts when they book a visit on our website form. The box is unchecked by default. Consent is a condition of purchase. ${text(40)}`;
  assert.ok(find(validateCampaign(campaign({ message_flow: flow })).issues, 'flow_condition'));
});

test('flow_condition and flow_unchecked when the checkbox is not optional', () => {
  const flow = `Customers agree to texts when they book a visit on our website form. The checkbox is not optional. ${text(40)}`;
  const { issues } = validateCampaign(campaign({ message_flow: flow }));
  assert.ok(find(issues, 'flow_condition'));
  assert.ok(find(issues, 'flow_unchecked'));
});

test('flow_double_opt_in for marketing with spoken consent and no confirmation', () => {
    const flow = 'Customers agree verbally by phone to receive offers. The agent reads a script and records the answer. Consent is not a condition of purchase and is optional.';
    const result = validateCampaign(campaign({ message_flow: flow, use_cases: [sample('MARKETING', `${NAME}: new offers this week. Reply STOP to opt out.`)] }));
    assert.ok(find(result.issues, 'flow_double_opt_in', 'campaign.message_flow'));
  });

  test('flow_double_opt_in is quiet with a confirmation step or without marketing', () => {
    const base = 'Customers agree verbally by phone to receive offers. The agent reads a script and records the answer. Consent is not a condition of purchase and is optional.';
    const marketing = [sample('MARKETING', `${NAME}: new offers this week. Reply STOP to opt out.`)];
    assert.equal(find(validateCampaign(campaign({ message_flow: `${base} A confirmation text must be answered with YES.`, use_cases: marketing })).issues, 'flow_double_opt_in'), undefined);
    assert.equal(find(validateCampaign(campaign({ message_flow: `${base} It is a double opt in.`, use_cases: marketing })).issues, 'flow_double_opt_in'), undefined);
    assert.equal(find(validateCampaign(campaign({ message_flow: base })).issues, 'flow_double_opt_in'), undefined);
  });

  test('no consent warning for an empty narrative, only the required error', () => {
    const result = validateCampaign(campaign({ message_flow: '' }));
    assert.ok(find(result.issues, 'required', 'campaign.message_flow'));
    assert.equal(result.issues.filter((entry) => entry.code.startsWith('flow_')).length, 0);
  });
});

describe('issuesFor, hasErrors and the result flags', () => {
  const issues = validateCampaign(campaign({ volume: 'x', use_cases: [sample('BOGUS', 'short')], opt_out_keywords: 'CANCEL' })).issues;

  test('issuesFor selects a path and everything below it', () => {
    const found = issuesFor(issues, ['campaign.use_cases']);
    assert.ok(found.length >= 2);
    assert.ok(found.every((entry) => entry.path.startsWith('campaign.use_cases')));
    assert.ok(found.some((entry) => entry.path === 'campaign.use_cases[0].use_case'));
    assert.ok(found.some((entry) => entry.path === 'campaign.use_cases[0].sample_messages[0]'));
  });

  test('issuesFor does not match a longer name that starts the same', () => {
    assert.deepEqual(issuesFor([{ path: 'campaign.use_cases_extra', severity: 'error', code: 'x', message: '', fix: '', source: '' }], ['campaign.use_cases']), []);
    assert.deepEqual(issuesFor(issues, ['campaign.use']), []);
  });

  test('issuesFor takes several prefixes and returns an empty list for none', () => {
    const both = issuesFor(issues, ['campaign.volume', 'campaign.opt_out_keywords']);
    assert.deepEqual([...new Set(both.map((entry) => entry.path))].sort(), ['campaign.opt_out_keywords', 'campaign.volume']);
    assert.deepEqual(issuesFor(issues, []), []);
  });

  test('hasErrors is true for an error and false for warnings only', () => {
    assert.equal(hasErrors(issues), true);
    const warnings = validateCampaign(campaign({ opt_out_keywords: 'CANCEL' })).issues;
    assert.ok(warnings.length > 0);
    assert.equal(hasErrors(warnings), false);
    assert.equal(hasErrors([]), false);
  });

  test('every issue has a path, a message, a fix and a source', () => {
    for (const entry of [...issues, ...validateBrand({}).issues]) {
      assert.ok(entry.path && entry.code && entry.message && entry.fix && entry.source, codes([entry]).join());
    }
  });

  test('a campaign with warnings only is still ok', () => {
    const result = validateCampaign(campaign({ opt_out_keywords: 'CANCEL' }));
    assert.equal(result.ok, true);
    assert.ok(result.warnings.length > 0);
    assert.equal(result.errors.length, 0);
  });
});

// Rules that the validation of POST /v3/channels/sms applied in a sandbox answer on 2026-12-29 and that neither the catalog nor the docs list. A real organization's brand
// has the state written out ("New York"), and Sent refused it with "state must be a 2-letter code for a US registration". The library said nothing.
describe('rules Sent applied in a sandbox answer', () => {
  test('a state written out is an error, a two letter code passes in either case', () => {
    const found = find(validateBrand(brand({ state: 'Oregon' })).issues, 'us_state', 'brand.state');
    assert.ok(found);
    assert.equal(found.severity, 'error');
    assert.match(found.fix, /NY/);
    for (const good of ['OR', 'or', 'ZZ']) assert.equal(find(validateBrand(brand({ state: good })).issues, 'us_state'), undefined, good);
  });

  test('a postal code that is not five digits is an error, also a ZIP+4', () => {
    for (const bad of ['ABCDE', '97201-1234', '9720', '972011']) {
      const found = find(validateBrand(brand({ postal_code: bad })).issues, 'us_postal_code', 'brand.postal_code');
      assert.ok(found, bad);
      assert.equal(found.severity, 'error');
    }
    assert.equal(find(validateBrand(brand({ postal_code: ' 97201 ' })).issues, 'us_postal_code'), undefined);
  });

  test('a country that is not a code or a known name is a warning, because Sent knows more names than the runtime', () => {
    for (const key of ['country', 'ein_issuing_country']) {
      const found = find(validateBrand(brand({ [key]: 'Narnia' })).issues, 'country_unknown', `brand.${key}`);
      assert.ok(found, key);
      assert.equal(found.severity, 'warning');
      assert.equal(validateBrand(brand({ [key]: 'Narnia' })).ok, true);
      for (const good of ['US', 'us', 'United States', 'united states', 'USA', 'United States of America', 'Canada']) assert.equal(find(validateBrand(brand({ [key]: good })).issues, 'country_unknown'), undefined, good);
    }
    assert.equal(find(validateBrand(brand({ ein_issuing_country: '' })).issues, 'country_unknown'), undefined);
  });

  test('the volume has an upper bound of a 32 bit integer', () => {
    assert.equal(find(validateCampaign(campaign({ volume: '2147483647' })).issues, 'volume_too_large'), undefined);
    const found = find(validateCampaign(campaign({ volume: '2147483648' })).issues, 'volume_too_large', 'campaign.volume');
    assert.ok(found);
    assert.equal(found.severity, 'error');
    assert.match(found.message, /2,147,483,647/);
  });
});
