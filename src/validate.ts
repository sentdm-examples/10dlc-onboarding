import { US_CATALOG_DATA } from './catalog-fixtures';
import { compileRegex, fieldByKey, parseCatalog, type TenDlcSpec, tenDlcSpec } from './catalog';
import type { CampaignFields, FieldSpec, UseCaseEntry } from './types';

// Checks a brand and a campaign before they go to Sent, against the compliance catalog of the market. Two kinds of finding:
//
//   error     Sent would refuse the request (a required field, a length, a regex, an option, a count). Each rule is in the catalog or on a page of
//             the docs that the finding names in `source`.
//   warning   The registration guide, the channel guide or the troubleshooting guide says reviewers and carriers look for it. Sent accepts the request,
//             and the campaign may still come back as ACTION_NEEDED or DECLINED. Warnings are checks of wording, so they can be wrong for an odd but valid text.

export type Severity = 'error' | 'warning';

export interface Issue {
  // A dotted path such as `brand.legal_name` or `campaign.use_cases[0].sample_messages[1]`.
  path: string;
  severity: Severity;
  code: string;
  message: string;
  fix: string;
  // The docs page the rule comes from, or `catalog` for a rule read from GET /v3/channels/sms/{country}/compliance.
  source: string;
}

export type VolumeTier = 'low' | 'standard';

// A campaign qualifies for low volume below 2,000 messages per day. At 2,000 or more it registers at the standard tier. The tier is locked once the
// campaign is submitted to The Campaign Registry. Source: "10DLC Registration Guide", "Choosing the right campaign type".
export const STANDARD_TIER_FROM = 2000;

export const MAX_USE_CASES = 5;
export const MAX_SAMPLES = 5;

// Values the API refuses as an explicit use case: Sent derives them from the volume and the use cases. Source: "Register 10DLC Campaigns via the API".
export const DERIVED_USE_CASES = ['LOW_VOLUME', 'MIXED'] as const;

export type BrandDraft = Partial<Record<string, string>>;
export type CampaignDraft = Partial<Omit<CampaignFields, 'volume' | 'use_cases'>> & { volume?: string | number; use_cases?: UseCaseEntry[] };

const GUIDE = '10dlc-registration';
const CAMPAIGNS_API = '10dlc-campaigns-api';
const CHANNELS = 'managing-channels';
const TROUBLESHOOTING = 'troubleshooting/compliance';

// The Sent docs do not list these rules, and the compliance catalog does not carry them. They are what the validation of `POST /v3/channels/sms` said in a sandbox answer
// (2026-12-29): a two letter US state, a five digit US postal code, a country Sent can match, and a volume that fits a 32 bit integer.
const SANDBOX_ANSWER = 'sandbox-answer';
export const MAX_VOLUME = 2_147_483_647;

export const DEFAULT_SPEC: TenDlcSpec = (() => {
  const spec = tenDlcSpec(parseCatalog(US_CATALOG_DATA));
  if (!spec) throw new Error('The bundled US catalog has no TEN_DLC entry.');
  return spec;
})();

const clean = (value: unknown): string => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');

export function volumeOf(value: string | number | undefined): number | null {
  const raw = clean(value);
  if (!/^\d{1,15}$/.test(raw)) return null;
  const amount = Number(raw);
  return amount > 0 && Number.isSafeInteger(amount) ? amount : null;
}

export const tierOf = (volume: number): VolumeTier => (volume >= STANDARD_TIER_FROM ? 'standard' : 'low');

const issue = (path: string, severity: Severity, code: string, message: string, fix: string, source: string): Issue => ({ path, severity, code, message, fix, source });

const label = (key: string): string => key.replace(/_/g, ' ');

// The rules the catalog states for one value: required, length, regex, options.
function checkValue(path: string, spec: FieldSpec, value: string): Issue[] {
  const found: Issue[] = [];
  const name = label(spec.key);
  if (value === '') {
    if (spec.required) found.push(issue(path, 'error', 'required', `The ${name} is missing.`, `Fill in the ${name}.`, 'catalog'));
    return found;
  }
  if (spec.minLength !== null && value.length < spec.minLength) {
    found.push(issue(path, 'error', 'too_short', `The ${name} has ${value.length} characters and needs at least ${spec.minLength}.`, `Write at least ${spec.minLength} characters in the ${name}.`, 'catalog'));
  }
  if (spec.maxLength !== null && value.length > spec.maxLength) {
    found.push(issue(path, 'error', 'too_long', `The ${name} has ${value.length} characters and may have at most ${spec.maxLength}.`, `Shorten the ${name} to ${spec.maxLength} characters or fewer.`, 'catalog'));
  }
  if (spec.options.length > 0 && !spec.options.includes(value)) {
    found.push(issue(path, 'error', 'option', `"${value}" is not one of the accepted values for the ${name}.`, `Choose one of ${spec.options.join(', ')}.`, 'catalog'));
  }
  const pattern = compileRegex(spec.regex);
  if (pattern && !pattern.test(value)) {
    found.push(issue(path, 'error', 'format', spec.regexMessage ?? `The ${name} is not in the format Sent accepts.`, formatHint(spec), 'catalog'));
  }
  return found;
}

function formatHint(spec: FieldSpec): string {
  switch (spec.type) {
    case 'EMAIL':
      return 'Use an address like name@example.com.';
    case 'PHONE':
      return 'Use E.164: a plus sign, the country code and the number, with no spaces, for example +12125550142.';
    case 'URL':
      return 'Use a full address that starts with http:// or https://, for example https://example.com.';
    default:
      return `Match the pattern ${spec.regex ?? ''}`.trim();
  }
}

export interface ValidationResult {
  ok: boolean;
  issues: Issue[];
  errors: Issue[];
  warnings: Issue[];
}

const result = (issues: Issue[]): ValidationResult => {
  const errors = issues.filter((entry) => entry.severity === 'error');
  return { ok: errors.length === 0, issues, errors, warnings: issues.filter((entry) => entry.severity === 'warning') };
};

// Every country name the runtime knows in English, in lower case. Sent matches the country of a brand against a code or a name and refuses what it cannot match, so a name
// that is not here is a warning and not an error: Sent knows more names (Czech Republic, Turkey, Ivory Coast) than the runtime does.
let countryNames: Set<string> | null = null;
const knownCountry = (value: string): boolean => {
  const text = value.trim().toLowerCase();
  if (/^[a-z]{2}$/.test(text) || text === 'usa' || text === 'united states of america') return true;
  if (countryNames === null) {
    countryNames = new Set();
    const names = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
    for (const first of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') for (const second of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      const name = names.of(`${first}${second}`);
      if (name) countryNames.add(name.toLowerCase());
    }
  }
  return countryNames.has(text);
};

function usAddressChecks(brand: BrandDraft): Issue[] {
  const found: Issue[] = [];
  const state = clean(brand.state);
  if (state !== '' && !/^[A-Za-z]{2}$/.test(state)) {
    found.push(issue('brand.state', 'error', 'us_state', `The state "${state}" is not a two letter code.`, 'For a US registration write the two letter code of the state, for example NY.', SANDBOX_ANSWER));
  }
  const postal = clean(brand.postal_code);
  if (postal !== '' && !/^\d{5}$/.test(postal)) {
    found.push(issue('brand.postal_code', 'error', 'us_postal_code', `The postal code "${postal}" is not five digits.`, 'For a US registration write the five digit ZIP code, for example 10011. A ZIP+4 code is refused.', SANDBOX_ANSWER));
  }
  for (const key of ['country', 'ein_issuing_country'] as const) {
    const value = clean(brand[key]);
    if (value !== '' && !knownCountry(value)) {
      found.push(issue(`brand.${key}`, 'warning', 'country_unknown', `"${value}" is not a two letter country code or a country name this check knows.`, 'Sent refuses a country it cannot match. Write the two letter code, for example US.', SANDBOX_ANSWER));
    }
  }
  return found;
}

export function validateBrand(brand: BrandDraft, spec: TenDlcSpec = DEFAULT_SPEC): ValidationResult {
  const issues: Issue[] = [];
  for (const field of spec.brand) issues.push(...checkValue(`brand.${field.key}`, field, clean(brand[field.key])));

  const legal = clean(brand.legal_name);
  const business = clean(brand.business_name);
  if (business !== '' && legal !== '' && business.toLowerCase() === legal.toLowerCase() && /\b(llc|l\.l\.c|inc|incorporated|corp|corporation|ltd|limited|co)\b\.?$/i.test(business)) {
    issues.push(
      issue(
        'brand.business_name',
        'warning',
        'brand_name_is_legal_name',
        'The brand name is the legal name with its company suffix.',
        'Use the name customers know you by, as it appears on your website and receipts. The legal name has its own field.',
        GUIDE,
      ),
    );
  }
  const taxId = clean(brand.tax_id);
  if (taxId !== '' && clean(brand.tax_id_type) === 'us_ein' && taxId.replace(/\D/g, '').length !== 9) {
    issues.push(issue('brand.tax_id', 'warning', 'ein_digits', 'A US EIN has nine digits.', 'Check the number against your IRS letter. Write it as 12-3456789.', TROUBLESHOOTING));
  }
  issues.push(...usAddressChecks(brand));
  return result(issues);
}

const keywordList = (value: string): string[] => value.split(',').map((word) => word.trim());

const mentions = (text: string, ...patterns: RegExp[]): boolean => patterns.every((pattern) => pattern.test(text));

const BRAND_FALLBACK = 'your brand name';

// Looks for the elements the registration guide lists for the three autoresponses and the sample messages. A check of wording, so a warning.
function guideChecks(campaign: CampaignDraft, brandName: string): Issue[] {
  const found: Issue[] = [];
  const name = brandName || BRAND_FALLBACK;
  const has = (text: string): boolean => (brandName === '' ? true : text.toLowerCase().includes(brandName.toLowerCase()));

  const optIn = clean(campaign.opt_in_message);
  if (optIn !== '') {
    const missing: string[] = [];
    if (!has(optIn)) missing.push(`the brand name (${name})`);
    if (!mentions(optIn, /\bHELP\b/i)) missing.push('"Reply HELP for help"');
    if (!mentions(optIn, /\bSTOP\b/i)) missing.push('"Reply STOP to opt out"');
    if (!mentions(optIn, /\bdata rates\b/i)) missing.push('"Msg & data rates may apply"');
    if (!mentions(optIn, /\b(msg|message)\.? (frequency|freq)\b/i)) missing.push('"Msg frequency may vary"');
    if (missing.length > 0) {
      found.push(issue('campaign.opt_in_message', 'warning', 'opt_in_elements', `The opt in confirmation does not mention ${list(missing)}.`, 'The guide lists these elements for the reply to START: the brand name, HELP, STOP, "Msg and data rates may apply" and "Msg frequency may vary".', GUIDE));
    }
  }
  const optOut = clean(campaign.opt_out_message);
  if (optOut !== '') {
    const missing: string[] = [];
    if (!has(optOut)) missing.push(`the brand name (${name})`);
    if (!mentions(optOut, /\b(unsubscrib|opted out|opt(ed)? out|stopped|removed)/i)) missing.push('that the person is unsubscribed');
    if (!mentions(optOut, /\b(no (more|further)|not (receive|get)|will not|won't)\b/i)) missing.push('that no more messages will be sent');
    if (missing.length > 0) {
      found.push(issue('campaign.opt_out_message', 'warning', 'opt_out_elements', `The opt out confirmation does not mention ${list(missing)}.`, 'The guide lists these elements for the reply to STOP: the brand name, a confirmation of the unsubscription, and a notice that no more messages will be sent.', GUIDE));
    }
  }
  const help = clean(campaign.help_message);
  if (help !== '') {
    const missing: string[] = [];
    if (!has(help)) missing.push(`the brand name (${name})`);
    const looksLikeEmail = help.split(/\s+/).some((raw) => {
      let end = raw.length;
      while (end > 0 && '.,;:!?)'.includes(raw.charAt(end - 1))) end--;
      const word = raw.slice(0, end);
      const at = word.indexOf('@');
      return at > 0 && at === word.lastIndexOf('@') && word.indexOf('.', at) > at + 1;
    });
    const digits = help.replace(/\D/g, '').length;
    const contact = looksLikeEmail || /https?:\/\/\S+/i.test(help) || digits >= 7;
    if (!contact) missing.push('an email, a toll free number or a URL where support can be reached');
    if (missing.length > 0) {
      found.push(issue('campaign.help_message', 'warning', 'help_elements', `The help reply does not mention ${list(missing)}.`, 'The guide lists these elements for the reply to HELP: the brand name and an email, toll free number or URL for support.', GUIDE));
    }
  }

  (campaign.use_cases ?? []).forEach((entry, index) => {
    (entry.sample_messages ?? []).forEach((sample, at) => {
      const text = clean(sample);
      if (text === '') return;
      const path = `campaign.use_cases[${index}].sample_messages[${at}]`;
      const missing: string[] = [];
      if (!has(text)) missing.push(`the brand name (${name})`);
      if (!/\bSTOP\b/i.test(text)) missing.push('opt out instructions such as "Reply STOP to opt out"');
      if (missing.length > 0) {
        found.push(issue(path, 'warning', 'sample_elements', `This sample message does not include ${list(missing)}.`, 'The guide asks for your brand name and the opt out instructions in each sample message.', GUIDE));
      }
    });
  });
  return found;
}

function list(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}`;
}

function consentChecks(campaign: CampaignDraft): Issue[] {
  const flow = clean(campaign.message_flow);
  if (flow === '') return [];
  const found: Issue[] = [];
  const path = 'campaign.message_flow';
  const web = /\b(web|website|form|checkout|checkbox|check box|page|site|app|sign.?up|booking)\b/i.test(flow);
  const spoken = /\b(verbal|spoken|phone call|by phone|in person|in-person|script)\b/i.test(flow);
  if (flow.length < 120) {
    found.push(issue(path, 'warning', 'flow_vague', 'The consent narrative is short, and carriers reject vague descriptions.', 'Say where opt in happens, who sees it, that the box is unchecked by default, and that consent is not a condition of purchase.', CHANNELS));
  }
  if (web && !/\b(unchecked|not pre-?checked|isn'?t pre-?checked|not checked by default|empty box|optional)\b/i.test(flow)) {
    found.push(issue(path, 'warning', 'flow_unchecked', 'The consent narrative does not say that the checkbox starts unchecked.', 'The checkbox cannot be pre checked. Say that it is unchecked by default and optional.', GUIDE));
  }
  if (!/\bcondition of\b|\bnot required\b|\boptional\b|\bnot a requirement\b/i.test(flow)) {
    found.push(issue(path, 'warning', 'flow_condition', 'The consent narrative does not say that consent is not a condition of purchase.', 'Add a sentence such as "Consent is not a condition of purchase." The troubleshooting guide asks for separate, voluntary consent.', TROUBLESHOOTING));
  }
  const marketing = (campaign.use_cases ?? []).some((entry) => entry.use_case === 'MARKETING');
  if (spoken && marketing && !/\bdouble\b|\bconfirm/i.test(flow)) {
    found.push(issue(path, 'warning', 'flow_double_opt_in', 'Marketing with spoken consent needs a double opt in.', 'Describe the second step, such as a confirmation text the person answers with YES.', GUIDE));
  }
  return found;
}

function keywordChecks(campaign: CampaignDraft): Issue[] {
  const found: Issue[] = [];
  const sets = new Map<string, string[]>();
  for (const key of ['opt_in_keywords', 'opt_out_keywords', 'help_keywords'] as const) {
    const raw = clean(campaign[key]);
    if (raw === '') continue;
    const words = keywordList(raw);
    sets.set(key, words.map((word) => word.toUpperCase()));
    if (words.some((word) => word === '')) {
      found.push(issue(`campaign.${key}`, 'error', 'keywords_format', `The ${label(key)} are a comma separated list with an empty entry.`, 'Write the keywords separated by commas, for example START,YES.', 'catalog'));
    }

  }
  const expected: [string, string][] = [
    ['opt_out_keywords', 'STOP'],
    ['help_keywords', 'HELP'],
    ['opt_in_keywords', 'START'],
  ];
  for (const [key, word] of expected) {
    const words = sets.get(key);
    if (words && !words.includes(word)) {
      found.push(issue(`campaign.${key}`, 'warning', 'keyword_missing', `The ${label(key)} do not include ${word}.`, `The guide describes ${word} and related keywords for this reply. Add ${word} to the list.`, GUIDE));
    }
  }
  const inWords = sets.get('opt_in_keywords') ?? [];
  const outWords = sets.get('opt_out_keywords') ?? [];
  const both = [...new Set(inWords.filter((word) => word !== '' && outWords.includes(word)))];
  if (both.length > 0) {
    const words = new Intl.ListFormat('en').format(both);
    found.push(issue('campaign.opt_out_keywords', 'warning', 'keyword_overlap', `${words} ${both.length === 1 ? 'is' : 'are'} in the opt in keywords and in the opt out keywords.`, 'A keyword can start or end messages, not both. Remove it from one list.', GUIDE));
  }
  return found;
}

export function validateCampaign(input: CampaignDraft, spec: TenDlcSpec = DEFAULT_SPEC, context: { brandName?: string } = {}): ValidationResult {
  const issues: Issue[] = [];
  const campaign: CampaignDraft = { ...input, volume: clean(input.volume) };

  for (const field of spec.campaign) {
    if (field.key === 'use_cases' || field.key === 'volume') continue;
    issues.push(...checkValue(`campaign.${field.key}`, field, clean((campaign as Record<string, unknown>)[field.key])));
  }

  const cases = campaign.use_cases ?? [];
  const useCaseSpec = fieldByKey(spec.campaign, 'use_cases');
  const sampleSpec = useCaseSpec ? fieldByKey(useCaseSpec.fields, 'sample_messages') : undefined;
  const options = (useCaseSpec ? fieldByKey(useCaseSpec.fields, 'use_case')?.options : undefined) ?? [];

  if (cases.length === 0) {
    issues.push(issue('campaign.use_cases', 'error', 'required', 'No use case is chosen.', 'Choose one to five use cases that match the messages you send.', CAMPAIGNS_API));
  }
  if (cases.length > MAX_USE_CASES) {
    issues.push(issue('campaign.use_cases', 'error', 'too_many_use_cases', `${cases.length} use cases are listed and the limit is ${MAX_USE_CASES}.`, `Keep at most ${MAX_USE_CASES} use cases.`, CAMPAIGNS_API));
  }
  let samples = 0;
  cases.forEach((entry, index) => {
    const path = `campaign.use_cases[${index}]`;
    const name = clean(entry.use_case);
    if ((DERIVED_USE_CASES as readonly string[]).includes(name)) {
      issues.push(issue(`${path}.use_case`, 'error', 'derived_use_case', `${name} cannot be chosen: Sent derives it from the daily volume and the use cases you supply.`, 'Choose the real use cases, such as CUSTOMER_CARE or MARKETING. Sent adds MIXED or LOW_VOLUME itself.', CAMPAIGNS_API));
    } else if (name === '') {
      issues.push(issue(`${path}.use_case`, 'error', 'required', 'A use case is not chosen.', 'Choose a use case, or remove the empty entry.', 'catalog'));
    } else if (options.length > 0 && !options.includes(name)) {
      issues.push(issue(`${path}.use_case`, 'error', 'option', `"${name}" is not a use case Sent accepts.`, `Choose one of ${options.join(', ')}.`, 'catalog'));
    }
    const written = (entry.sample_messages ?? []).map(clean).filter((sample) => sample !== '');
    samples += written.length;
    if (written.length === 0) {
      issues.push(issue(`${path}.sample_messages`, 'error', 'no_samples', `The use case ${name || 'above'} has no sample message.`, 'Add at least one example message for each use case.', CAMPAIGNS_API));
    }
    (entry.sample_messages ?? []).forEach((sample, at) => {
      if (clean(sample) === '') return;
      if (sampleSpec) issues.push(...checkValue(`${path}.sample_messages[${at}]`, { ...sampleSpec, key: 'sample message', required: true, options: [] }, clean(sample)));
    });
  });
  if (samples > MAX_SAMPLES) {
    issues.push(issue('campaign.use_cases', 'error', 'too_many_samples', `${samples} sample messages are listed and the limit is ${MAX_SAMPLES} across the campaign.`, `Keep at most ${MAX_SAMPLES} samples in total.`, CAMPAIGNS_API));
  }

  const volume = volumeOf(campaign.volume);
  if (clean(campaign.volume) === '') {
    issues.push(issue('campaign.volume', 'error', 'required', 'The expected volume is missing.', 'Enter the number of messages this campaign will send per day, as a whole number such as 1000.', CAMPAIGNS_API));
  } else if (volume === null) {
    issues.push(issue('campaign.volume', 'error', 'volume_format', 'The volume is not a positive whole number.', 'Enter the messages you expect to send per day as digits only, for example 1000.', CAMPAIGNS_API));
  } else if (volume > MAX_VOLUME) {
    issues.push(issue('campaign.volume', 'error', 'volume_too_large', `The volume is above ${MAX_VOLUME.toLocaleString('en-US')}, the most Sent takes.`, 'Enter the messages you expect to send per day, for example 10000.', SANDBOX_ANSWER));
  }
  const tier = volume === null ? null : tierOf(volume);
  if (tier === 'standard' && cases.length === 1 && samples < 2) {
    issues.push(issue('campaign.use_cases', 'error', 'standard_samples', 'A standard campaign with one use case needs at least two sample messages.', 'Add a second sample message, or lower the volume if it is below 2,000 a day.', GUIDE));
  }
  if (cases.some((entry) => entry.use_case === 'M2M')) {
    if (cases.length > 1) issues.push(issue('campaign.use_cases', 'error', 'm2m_alone', 'M2M must be the only use case of a campaign.', 'Remove the other use cases, or remove M2M.', CAMPAIGNS_API));
    cases.forEach((entry, index) => {
      if (entry.use_case === 'M2M' && tier === 'low') issues.push(issue(`campaign.use_cases[${index}].use_case`, 'error', 'm2m_standard', 'M2M is available only as the sole use case of a standard campaign, which starts at 2,000 messages a day.', 'Raise the volume to 2,000 or more, or choose another use case.', CAMPAIGNS_API));
    });
  }

  issues.push(...keywordChecks(campaign), ...consentChecks(campaign), ...guideChecks(campaign, context.brandName ?? ''));
  return result(issues);
}

// The tier a draft falls in, or null when its volume is not a positive whole number.
export function campaignTier(campaign: CampaignDraft): VolumeTier | null {
  const volume = volumeOf(campaign.volume);
  return volume === null ? null : tierOf(volume);
}

// Issues whose path is under one of the given prefixes. The wizard checks one step at a time with this.
export function issuesFor(issues: readonly Issue[], prefixes: readonly string[]): Issue[] {
  return issues.filter((entry) => prefixes.some((prefix) => entry.path === prefix || entry.path.startsWith(`${prefix}.`) || entry.path.startsWith(`${prefix}[`)));
}

export const hasErrors = (issues: readonly Issue[]): boolean => issues.some((entry) => entry.severity === 'error');
