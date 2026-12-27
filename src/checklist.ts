import type { FieldSpec, NumberTypeEntry } from './types';

// A checklist made from the compliance catalog (GET /v3/channels/sms/{country}/compliance): one item for each value the market asks for, with the rules the catalog
// states, then the items the registration guide adds for US 10DLC. A person ticks them off before submitting. The catalog describes the market and holds nothing of the account.

export type ChecklistGroup = 'Business identity' | 'Brand' | 'Campaign' | 'Messages and consent' | 'Documents' | 'Market answers';

export interface ChecklistItem {
  id: string;
  group: ChecklistGroup;
  title: string;
  detail: string;
  required: boolean;
  // `catalog` for a rule read from the compliance catalog, otherwise the docs page.
  source: string;
}

const IDENTITY = new Set(['legal_name', 'entity_type', 'tax_id', 'tax_id_type', 'ein_issuing_country', 'street', 'city', 'state', 'postal_code', 'country']);
const MESSAGE_FIELDS = new Set(['message_flow', 'opt_in_keywords', 'opt_out_keywords', 'help_keywords', 'opt_in_message', 'opt_out_message', 'help_message', 'privacy_policy_link', 'terms_and_conditions_link']);

const words = (key: string): string => key.replace(/_/g, ' ').replace(/^./, (first) => first.toUpperCase());

// The rules of a field in one sentence each.
export function describeRules(field: FieldSpec): string {
  const rules: string[] = [];
  rules.push(field.required ? 'Required.' : 'Optional.');
  if (field.minLength !== null && field.maxLength !== null) rules.push(`${field.minLength} to ${field.maxLength} characters.`);
  else if (field.minLength !== null) rules.push(`At least ${field.minLength} characters.`);
  else if (field.maxLength !== null) rules.push(`At most ${field.maxLength} characters.`);
  if (field.options.length > 0) rules.push(`One of ${field.options.join(', ')}.`);
  if (field.regexMessage) rules.push(field.regexMessage);
  else if (field.type === 'EMAIL') rules.push('An email address.');
  else if (field.type === 'PHONE') rules.push('A phone number in E.164, such as +12125550142.');
  else if (field.type === 'URL') rules.push('A web address that starts with http:// or https://.');
  else if (field.type === 'NUMBER') rules.push('A number.');
  return rules.join(' ');
}

function fromField(field: FieldSpec, group: ChecklistGroup, prefix: string): ChecklistItem[] {
  if (field.type === 'OBJECT' || (field.type === 'LIST' && field.fields.length > 0)) {
    return field.fields.flatMap((member) => fromField(member, group, `${prefix}.${field.key}`));
  }
  return [{ id: `${prefix}.${field.key}`, group, title: words(field.key), detail: describeRules(field), required: field.required, source: 'catalog' }];
}

const GUIDE = '10DLC Registration Guide';

// Items the registration guide adds for US 10DLC: what reviewers check beyond the fields.
const TEN_DLC_GUIDE_ITEMS: readonly ChecklistItem[] = [
  { id: 'guide.brand_name', group: 'Brand', title: 'Brand name is how customers know you', detail: 'Use the name on your website and receipts, not necessarily the legal name. It appears in your messages.', required: true, source: GUIDE },
  { id: 'guide.website_live', group: 'Brand', title: 'The website is live and public', detail: 'It must be reachable at the time of review: not localhost, not behind a login, not a placeholder page.', required: true, source: 'Compliance and 10DLC issues' },
  { id: 'guide.privacy_sms', group: 'Messages and consent', title: 'The privacy policy mentions texting', detail: 'It must be live and say that you send SMS or messaging communications and how people opt out.', required: true, source: 'Compliance and 10DLC issues' },
  { id: 'guide.volume_tier', group: 'Campaign', title: 'The daily volume is what you expect', detail: 'Below 2,000 messages a day is low volume and 2,000 or more is standard. Submission locks the tier, so check the estimate first. Send the volume as a positive whole number in a string.', required: true, source: GUIDE },
  { id: 'guide.use_cases', group: 'Campaign', title: 'One to five use cases that match your traffic', detail: 'Carriers compare the registered use case with your actual messages, and a mismatch leads to filtering or suspension. MIXED and LOW_VOLUME are chosen by Sent, not by you.', required: true, source: GUIDE },
  { id: 'guide.samples', group: 'Messages and consent', title: 'A sample message for each use case', detail: 'At least one for each use case and at most five in all. A standard campaign with one use case needs at least two. Put the brand name and the opt out words in each.', required: true, source: GUIDE },
  { id: 'guide.opt_in_method', group: 'Messages and consent', title: 'The opt in method is written down', detail: 'Web form, spoken consent, inbound keyword or paper form. Describe it as the message flow. Marketing with spoken consent needs a double opt in.', required: true, source: GUIDE },
  { id: 'guide.form_program', group: 'Messages and consent', title: 'The opt in form names the program', detail: 'Visible before the person submits: who is texting and what the program is.', required: true, source: GUIDE },
  { id: 'guide.form_frequency', group: 'Messages and consent', title: 'The opt in form states the message frequency', detail: 'Something concrete, such as "Max 4 msgs/month", not "frequency may vary".', required: true, source: GUIDE },
  { id: 'guide.form_cost', group: 'Messages and consent', title: 'The opt in form warns about cost', detail: '"Msg & data rates may apply".', required: true, source: GUIDE },
  { id: 'guide.form_optout', group: 'Messages and consent', title: 'The opt in form says how to opt out', detail: '"Reply STOP to opt out" or "Text STOP to cancel".', required: true, source: GUIDE },
  { id: 'guide.form_links', group: 'Messages and consent', title: 'The opt in form links to the privacy policy and the terms', detail: 'Direct links, clearly visible before the person submits.', required: true, source: GUIDE },
  { id: 'guide.form_checkbox', group: 'Messages and consent', title: 'The consent checkbox is voluntary, distinct and unchecked', detail: 'SMS consent is explicit, typically an unchecked optional checkbox. It cannot be pre checked, and it is not bundled with a mandatory agreement.', required: true, source: GUIDE },
  { id: 'guide.reply_start', group: 'Messages and consent', title: 'A reply to START', detail: 'Brand name, Reply HELP for help, Reply STOP to opt out, Msg and data rates may apply, Msg frequency may vary.', required: true, source: GUIDE },
  { id: 'guide.reply_stop', group: 'Messages and consent', title: 'A reply to STOP', detail: 'Brand name, confirmation that the person is unsubscribed, and a notice that no more messages will be sent.', required: true, source: GUIDE },
  { id: 'guide.reply_help', group: 'Messages and consent', title: 'A reply to HELP', detail: 'Brand name and an email, a toll free number or a URL where support can be reached.', required: true, source: GUIDE },
  { id: 'guide.each_client', group: 'Campaign', title: 'One registration for each business you send for', detail: 'Agencies and platforms register each client separately. Clients cannot be bundled under one campaign.', required: false, source: GUIDE },
];

export interface Checklist {
  country: string;
  type: string;
  items: ChecklistItem[];
  groups: ChecklistGroup[];
}

const ORDER: ChecklistGroup[] = ['Business identity', 'Brand', 'Campaign', 'Messages and consent', 'Documents', 'Market answers'];

export function buildChecklist(country: string, entry: NumberTypeEntry): Checklist {
  const items: ChecklistItem[] = [];
  const brand = entry.compliance.find((field) => field.key === 'brand');
  const campaign = entry.compliance.find((field) => field.key === 'campaign');
  if (brand && campaign) {
    for (const field of brand.fields) items.push(...fromField(field, IDENTITY.has(field.key) ? 'Business identity' : 'Brand', 'brand'));
    for (const field of campaign.fields) items.push(...fromField(field, MESSAGE_FIELDS.has(field.key) ? 'Messages and consent' : 'Campaign', 'campaign'));
    items.push(...TEN_DLC_GUIDE_ITEMS);
  } else {
    for (const field of entry.compliance) items.push(...fromField(field, 'Market answers', 'answer'));
  }
  for (const document of entry.documents) {
    const formats = document.acceptedFormats.length > 0 ? ` Accepted formats: ${document.acceptedFormats.join(', ')}.` : '';
    items.push({ id: `document.${document.key}`, group: 'Documents', title: document.name, detail: `${document.description.split('\n')[0] ?? ''}${formats}`.trim(), required: document.required, source: 'catalog' });
  }
  const groups = ORDER.filter((group) => items.some((item) => item.group === group));
  return { country, type: entry.type, items, groups };
}
