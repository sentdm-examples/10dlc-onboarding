import type { Issue } from './validate';
import type { BrandDraft, CampaignDraft } from './validate';

// The steps of the onboarding wizard and the words on each field. The steps follow how the registration guide asks for the information: who the business is,
// what customers know it as, what the campaign sends, the sample messages, how people consent, and a review.

export type StepId = 'identity' | 'brand' | 'use-case' | 'samples' | 'consent' | 'review';

export interface Step {
  id: StepId;
  title: string;
  intro: string;
}

export const STEPS: readonly Step[] = [
  { id: 'identity', title: 'Business identity', intro: 'The Campaign Registry checks that your business is real from what you enter here. Use the details on your official registration documents.' },
  { id: 'brand', title: 'Brand', intro: 'How customers know you, and who Sent can contact about the registration.' },
  { id: 'use-case', title: 'Campaign use case', intro: 'What you send, and how much. Pick the use cases that match your real traffic: carriers compare the registration with what you send.' },
  { id: 'samples', title: 'Sample messages', intro: 'At least one example for each use case, and at most five in all. Put your brand name and the opt out words in each one.' },
  { id: 'consent', title: 'Consent and replies', intro: 'How people agree to get texts, the words that start and stop them, and the three automatic replies carriers require.' },
  { id: 'review', title: 'Review', intro: 'Everything in one place, with what Sent would refuse and what reviewers look for.' },
];

export type Control = 'text' | 'email' | 'tel' | 'url' | 'textarea' | 'select';

export interface FieldUi {
  key: string;
  scope: 'brand' | 'campaign';
  step: StepId;
  label: string;
  hint: string;
  control: Control;
  autocomplete?: string;
  placeholder?: string;
}

// Brand fields, in the order the wizard shows them.
export const BRAND_FIELDS: readonly FieldUi[] = [
  { key: 'legal_name', scope: 'brand', step: 'identity', label: 'Legal business name', hint: 'The name your business is registered under. It must match the name tied to your tax ID.', control: 'text', autocomplete: 'organization' },
  { key: 'entity_type', scope: 'brand', step: 'identity', label: 'Business type', hint: 'How the business is organized.', control: 'select' },
  { key: 'tax_id', scope: 'brand', step: 'identity', label: 'Tax ID', hint: 'For a US business, the nine digit EIN, written like 12-3456789.', control: 'text', autocomplete: 'off' },
  { key: 'tax_id_type', scope: 'brand', step: 'identity', label: 'Tax ID type', hint: 'For a US EIN, write us_ein.', control: 'text', placeholder: 'us_ein' },
  { key: 'ein_issuing_country', scope: 'brand', step: 'identity', label: 'Country that issued the tax ID', hint: 'Optional.', control: 'text', placeholder: 'US' },
  { key: 'street', scope: 'brand', step: 'identity', label: 'Street address', hint: 'The registered address of the business.', control: 'text', autocomplete: 'address-line1' },
  { key: 'city', scope: 'brand', step: 'identity', label: 'City', hint: '', control: 'text', autocomplete: 'address-level2' },
  { key: 'state', scope: 'brand', step: 'identity', label: 'State', hint: 'The two letter code, for example NY.', control: 'text', autocomplete: 'address-level1', placeholder: 'NY' },
  { key: 'postal_code', scope: 'brand', step: 'identity', label: 'Postal code', hint: 'Five digits, for example 10011.', control: 'text', autocomplete: 'postal-code' },
  { key: 'country', scope: 'brand', step: 'identity', label: 'Country', hint: 'The two letter code, for example US.', control: 'text', autocomplete: 'country', placeholder: 'US' },
  { key: 'business_name', scope: 'brand', step: 'brand', label: 'Brand name', hint: 'How customers know you, as on your website and receipts. It appears in your messages, so it is often not the legal name.', control: 'text' },
  { key: 'website', scope: 'brand', step: 'brand', label: 'Website', hint: 'A live, public page. Not localhost and not behind a login.', control: 'url', autocomplete: 'url', placeholder: 'https://example.com' },
  { key: 'contact_name', scope: 'brand', step: 'brand', label: 'Contact name', hint: 'The person Sent can ask about the registration.', control: 'text', autocomplete: 'name' },
  { key: 'contact_email', scope: 'brand', step: 'brand', label: 'Contact email', hint: '', control: 'email', autocomplete: 'email' },
  { key: 'contact_phone', scope: 'brand', step: 'brand', label: 'Contact phone', hint: 'In E.164: a plus sign, the country code and the number.', control: 'tel', autocomplete: 'tel', placeholder: '+12125550142' },
];

export const CAMPAIGN_FIELDS: readonly FieldUi[] = [
  { key: 'description', scope: 'campaign', step: 'use-case', label: 'Campaign description', hint: 'One or two sentences: who sends, what they send and why. At least 40 characters.', control: 'textarea' },
  { key: 'volume', scope: 'campaign', step: 'use-case', label: 'Messages per day', hint: 'A whole number. Below 2,000 a day is low volume and 2,000 or more is standard. The tier is locked once the campaign is filed.', control: 'text', placeholder: '1000' },
  { key: 'message_flow', scope: 'campaign', step: 'consent', label: 'How people opt in', hint: 'The consent narrative, in prose. Say where it happens, that the box is unchecked by default, and that consent is not a condition of purchase. At least 40 characters.', control: 'textarea' },
  { key: 'opt_in_keywords', scope: 'campaign', step: 'consent', label: 'Opt in keywords', hint: 'Separated by commas.', control: 'text', placeholder: 'START,YES' },
  { key: 'opt_out_keywords', scope: 'campaign', step: 'consent', label: 'Opt out keywords', hint: 'Separated by commas.', control: 'text', placeholder: 'STOP' },
  { key: 'help_keywords', scope: 'campaign', step: 'consent', label: 'Help keywords', hint: 'Separated by commas.', control: 'text', placeholder: 'HELP' },
  { key: 'opt_in_message', scope: 'campaign', step: 'consent', label: 'Reply to START', hint: 'Brand name, Reply HELP for help, Reply STOP to opt out, Msg and data rates may apply, Msg frequency may vary.', control: 'textarea' },
  { key: 'opt_out_message', scope: 'campaign', step: 'consent', label: 'Reply to STOP', hint: 'Brand name, a confirmation that the person is unsubscribed, and that no more messages will be sent.', control: 'textarea' },
  { key: 'help_message', scope: 'campaign', step: 'consent', label: 'Reply to HELP', hint: 'Brand name and an email, a toll free number or a URL for support.', control: 'textarea' },
  { key: 'privacy_policy_link', scope: 'campaign', step: 'consent', label: 'Privacy policy link', hint: 'It must be live and mention texting.', control: 'url', placeholder: 'https://example.com/privacy' },
  { key: 'terms_and_conditions_link', scope: 'campaign', step: 'consent', label: 'Terms and conditions link', hint: '', control: 'url', placeholder: 'https://example.com/terms' },
];

export const fieldUi = (scope: 'brand' | 'campaign', key: string): FieldUi | undefined => (scope === 'brand' ? BRAND_FIELDS : CAMPAIGN_FIELDS).find((field) => field.key === key);

// What each use case value is for. Source: "Register 10DLC Campaigns via the API", US Messaging Use Case Values.
export const USE_CASE_HELP: Record<string, string> = {
  MARKETING: 'Promotional offers, discounts, announcements',
  ACCOUNT_NOTIFICATION: 'Password resets, balance alerts, appointment reminders',
  CUSTOMER_CARE: 'Support conversations, ticket updates',
  FRAUD_ALERT: 'Suspicious activity notices',
  '2FA': 'One time passcodes, login verification',
  DELIVERY_NOTIFICATION: 'Order shipped, out for delivery',
  SECURITY_ALERT: 'Security incident notifications',
  M2M: 'Machine to machine traffic. Only as the sole use case of a standard campaign.',
  HIGHER_EDUCATION: 'Messaging from colleges and universities',
  POLLING_VOTING: 'Polling and voting notifications',
  PUBLIC_SERVICE_ANNOUNCEMENT: 'Public service announcements',
};

export interface Draft {
  brand: BrandDraft;
  campaign: CampaignDraft;
}

export const emptyDraft = (): Draft => ({ brand: {}, campaign: { use_cases: [{ use_case: '', sample_messages: [''] }], volume: '' } });

// A fictional business for trying the wizard: Juniper Home Services. Every number is in the reserved 555 range and every address is on an example domain.
export function sampleDraft(): Draft {
  return {
    brand: {
      legal_name: 'Juniper Home Services LLC',
      business_name: 'Juniper Home Services',
      entity_type: 'PRIVATE_PROFIT',
      tax_id: '12-3456789',
      tax_id_type: 'us_ein',
      ein_issuing_country: 'US',
      street: '400 Juniper Lane',
      city: 'Portland',
      state: 'OR',
      postal_code: '97201',
      country: 'US',
      website: 'https://juniper-home.example.com',
      contact_name: 'Dana Whitfield',
      contact_email: 'dana@juniper-home.example.com',
      contact_phone: '+12125550142',
    },
    campaign: {
      description: 'Appointment reminders and service updates for Juniper Home Services customers who book a home visit.',
      volume: '1500',
      use_cases: [
        { use_case: 'ACCOUNT_NOTIFICATION', sample_messages: ['Juniper Home Services: your visit is tomorrow between 9 and 11 am. Reply STOP to opt out.'] },
        { use_case: 'CUSTOMER_CARE', sample_messages: ['Juniper Home Services: thanks for your message, a technician will reply within the hour. Reply STOP to opt out.'] },
      ],
      message_flow:
        'Customers opt in when they book a visit on juniper-home.example.com by ticking an optional box that is unchecked by default and reads: I agree to receive texts about my visit. Consent is not a condition of purchase.',
      opt_in_keywords: 'START,YES',
      opt_out_keywords: 'STOP,CANCEL',
      help_keywords: 'HELP',
      opt_in_message: 'Juniper Home Services: you are subscribed to visit updates. Msg frequency may vary. Msg & data rates may apply. Reply HELP for help, STOP to opt out.',
      opt_out_message: 'Juniper Home Services: you have been unsubscribed and will not receive more messages.',
      help_message: 'Juniper Home Services: for help, email support@juniper-home.example.com. Reply STOP to opt out.',
      privacy_policy_link: 'https://juniper-home.example.com/privacy',
      terms_and_conditions_link: 'https://juniper-home.example.com/terms',
    },
  };
}

// The step an issue belongs to, by its path.
export function stepOf(issue: Pick<Issue, 'path' | 'code'>): StepId {
  const { path, code } = issue;
  if (path.startsWith('brand.')) {
    const key = path.slice('brand.'.length);
    return BRAND_FIELDS.find((field) => field.key === key)?.step ?? 'identity';
  }
  if (path.includes('.sample_messages') || code === 'no_samples' || code === 'too_many_samples' || code === 'standard_samples') return 'samples';
  if (path.startsWith('campaign.use_cases') || path === 'campaign.volume' || path === 'campaign.description') return 'use-case';
  const key = path.replace('campaign.', '');
  return CAMPAIGN_FIELDS.find((field) => field.key === key)?.step ?? 'consent';
}

export function issuesByStep(issues: readonly Issue[]): Record<StepId, Issue[]> {
  const grouped: Record<StepId, Issue[]> = { identity: [], brand: [], 'use-case': [], samples: [], consent: [], review: [] };
  for (const issue of issues) grouped[stepOf(issue)].push(issue);
  return grouped;
}
