import type { NumberTypeEntry, TermEntry } from './types';

// What the Sent docs say about how long registration takes and what it costs, and what the compliance catalog adds for one sender type. The panel of the console
// shows these and nothing else: no estimate of ours. Each fact names the page it comes from. Amounts are the ones the registration guide prints, and the guide says
// to check the dashboard rather than budget from them, so the panel says it too.

export interface Fact {
  text: string;
  source: string;
  url: string;
}

const GUIDE = 'https://docs.sent.dm/start/advanced/10dlc-registration';
const TROUBLE = 'https://docs.sent.dm/troubleshooting/compliance';
const CAMPAIGNS_API = 'https://docs.sent.dm/start/advanced/10dlc-campaigns-api';
const CHANNELS = 'https://docs.sent.dm/start/guides/managing-channels';

export const TIME_FACTS: readonly Fact[] = [
  { text: 'Most submissions come back approved within 1 to 3 business days.', source: '10DLC Registration Guide', url: GUIDE },
  { text: 'The Campaign Registry registration typically completes within 3 to 7 business days after your Sent compliance form is approved. During this window a send to a US number ends as FAILED with reason code DELIVERY_003, because the account has no US sender yet.', source: 'Compliance and 10DLC issues', url: TROUBLE },
  { text: 'Once the carriers approve the campaign, Sent acquires a phone number. Requesting specific area codes can extend this window.', source: 'Managing channels', url: CHANNELS },
  { text: 'Nothing on your side speeds up a review that is with The Campaign Registry or the carriers.', source: 'Managing channels', url: CHANNELS },
];

export const COST_FACTS: readonly Fact[] = [
  { text: 'The Campaign Registry charges pass through fees for campaign registration: $1.50 a month for a low volume mixed campaign and $10.00 a month for a standard, high volume one. Sent waives the first 12 months of these fees.', source: '10DLC Registration Guide, TCR fees', url: GUIDE },
  { text: 'Those are the registry\u2019s fees and not Sent\u2019s. Sent charges its own campaign fee on top. It depends on the volume tier you pick and is billed on its own schedule, which is not always monthly.', source: '10DLC Registration Guide, TCR fees', url: GUIDE },
  { text: 'The dashboard shows the exact amount and billing period for your tier when you register the campaign, before you confirm. Check there rather than budgeting from the registry table.', source: '10DLC Registration Guide, TCR fees', url: GUIDE },
  { text: 'Each accepted campaign creation adds a campaign, charged on submission.', source: 'Add a campaign to the US 10DLC market', url: CAMPAIGNS_API },
  { text: 'The fees in the compliance catalog cover numbers and exclude registration fees.', source: 'Register 10DLC campaigns via the API', url: CAMPAIGNS_API },
];

const UNIT: Record<string, string> = { DAYS: 'day', MONTHS: 'month', HOURS: 'hour', WEEKS: 'week' };

export function formatTerm(term: TermEntry): string | null {
  if (term.value === null || term.value === undefined) return null;
  const raw = (term.unit ?? '').toLowerCase();
  const unit = UNIT[term.unit ?? ''] ?? raw.replace(/s$/, '');
  const range = term.max_value ? `${term.value} to ${term.max_value}` : String(term.value);
  const many = (term.max_value ?? term.value) === 1 ? unit : `${unit}s`;
  return `${range} ${many}`;
}

export interface LiveFacts {
  eta: string | null;
  fees: string[];
  terms: string[];
}

// The eta, the per number fees and the terms the catalog lists for a sender type. For US TEN_DLC a real read listed none of them, and registration fees are not
// in the catalog, so the console falls back on the docs facts above.
export function catalogFacts(entry: NumberTypeEntry | null): LiveFacts {
  if (!entry) return { eta: null, fees: [], terms: [] };
  const eta = entry.eta ? formatTerm(entry.eta) : null;
  const fees = entry.fees.map((fee) => `${fee.name ?? 'Fee'}: ${fee.amount ?? 0} USD${fee.period === 'ONETIME' ? ' once' : fee.interval ? ` every ${fee.interval} ${(UNIT[fee.period ?? ''] ?? fee.period ?? '').toLowerCase()}${fee.interval === 1 ? '' : 's'}` : ''}`);
  const terms = entry.terms.flatMap((term) => {
    const written = formatTerm(term);
    return written ? [`${term.name ?? 'Term'}: ${written}`] : [];
  });
  return { eta: eta ? `${eta} to go live` : null, fees, terms };
}
