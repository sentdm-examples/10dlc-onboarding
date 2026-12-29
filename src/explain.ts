import type { SentApiError } from './errors';
import type { Campaign, SmsMarket, Vetting } from './types';

// Plain words for what a status, a reason code or an error means and what to do about it. Every sentence restates a page of the Sent docs, named in
// `source`. Sent's own `reason` sentence is shown next to these as it arrived and is never parsed: the docs say its wording may improve, so code
// branches on `reason_code`.

export type Holder = 'you' | 'sent' | 'registry' | 'nobody';

export interface Explanation {
  headline: string;
  // Who has to move next.
  holder: Holder;
  meaning: string;
  steps: string[];
  source: string;
}

const CHANNELS_GUIDE = 'https://docs.sent.dm/start/guides/managing-channels';
const ERROR_CATALOG = 'https://docs.sent.dm/reference/api/error-catalog';
const CAMPAIGNS_API = 'https://docs.sent.dm/start/advanced/10dlc-campaigns-api';

// CHANNEL_001 to CHANNEL_011. Source: "Error Catalog", Channel Status Reasons, and "Managing channels".
export const REASON_EXPLANATIONS: Record<string, Explanation> = {
  CHANNEL_001: {
    headline: 'Information is missing or was rejected',
    holder: 'you',
    meaning: 'Something the registration needs is outstanding, or Sent rejected what you sent. Nothing moves forward until you send it.',
    steps: [
      'Open the market and read which fields Sent names as outstanding.',
      'Compare your brand and campaign with the checklist and fix each field.',
      'Send corrected brand fields with PATCH /v3/channels/sms/US/TEN_DLC. Send campaign fields with PATCH /v3/channels/sms/US/TEN_DLC/campaigns/{campaignId}.',
    ],
    source: ERROR_CATALOG,
  },
  CHANNEL_002: {
    headline: 'The registration came back from review',
    holder: 'you',
    meaning: 'A reviewer sent the registration back for correction. Sent emails what to correct. The correction goes back for review when you send it.',
    steps: [
      'Read the email from Sent and the reason shown here.',
      'Correct the brand with the market PATCH, or the campaign with PATCH on the campaign. Only fields you name change.',
      'Send the fix. The campaign goes back to PENDING_REVIEW.',
    ],
    source: ERROR_CATALOG,
  },
  CHANNEL_003: {
    headline: 'The registration was rejected',
    holder: 'you',
    meaning: 'The registry could not verify the business identity, or the carriers declined every campaign of a US TEN_DLC market. Carrier rejection codes (805, 806, 851) name a category of problem and not the exact thing to change.',
    steps: [
      'Read the email Sent sent: it has the details of the rejection.',
      'For a declined campaign, contact support to have it refiled after you correct it. The campaign API refuses to change a campaign the carriers declined.',
      'For a brand the registry could not verify, correct the identity with the market PATCH (PATCH /v3/channels/sms/US/TEN_DLC) and check it against your official business records.',
    ],
    source: ERROR_CATALOG,
  },
  CHANNEL_004: {
    headline: 'The channel was suspended',
    holder: 'sent',
    meaning: 'The channel was suspended and cannot send.',
    steps: ['Contact support at support@sent.dm.'],
    source: ERROR_CATALOG,
  },
  CHANNEL_005: {
    headline: 'Setting the channel up failed',
    holder: 'sent',
    meaning: 'Sent could not finish setting the sender up.',
    steps: ['Contact support to retry.'],
    source: ERROR_CATALOG,
  },
  CHANNEL_006: {
    headline: 'No WhatsApp Business Account is connected',
    holder: 'you',
    meaning: 'This is a WhatsApp channel status and does not apply to a 10DLC market.',
    steps: ['Connect a WhatsApp Business Account in the Sent dashboard.'],
    source: ERROR_CATALOG,
  },
  CHANNEL_007: {
    headline: 'The WhatsApp account has no phone number',
    holder: 'you',
    meaning: 'This is a WhatsApp channel status and does not apply to a 10DLC market.',
    steps: ['Register a number on the WhatsApp Business Account.'],
    source: ERROR_CATALOG,
  },
  CHANNEL_008: {
    headline: 'The market has no sender',
    holder: 'sent',
    meaning: 'A working sender was lost because the number was released, its campaign lapsed or Sent removed it, or a sender still being set up was withdrawn. Sends to this market fail until a sender exists again.',
    steps: ['Contact support to restore the sender or to request a new one.', 'Hold US sends in your application until the market is ACTIVE again.', 'An expired campaign cannot be changed: add a new campaign with POST /v3/channels/sms/US/TEN_DLC/campaigns.'],
    source: ERROR_CATALOG,
  },
  CHANNEL_009: {
    headline: 'With The Campaign Registry or the carriers',
    holder: 'registry',
    meaning: 'The registration is filed, or assembled and queued for Sent to file. Their answer moves it to ACTIVE or back to ACTION_NEEDED. Nothing on your side speeds it up.',
    steps: ['Wait. The status changes on its own, and a channel webhook tells you when.', 'Hold US sends in your application until the market is ACTIVE.'],
    source: ERROR_CATALOG,
  },
  CHANNEL_010: {
    headline: 'Approved, and a number is being acquired',
    holder: 'sent',
    meaning: 'The carriers elected the campaign and Sent is acquiring a phone number. Requesting specific area codes can extend this window.',
    steps: ['Wait for channel.activated.', 'The market cannot send until a number has a sender_value.'],
    source: CHANNELS_GUIDE,
  },
  CHANNEL_011: {
    headline: 'Sent is setting the market up',
    holder: 'sent',
    meaning: 'No registration has started yet, or Sent is still assembling it. Nothing is required from you.',
    steps: ['Wait for channel.activated, or for the status to change.', 'If the market never moves and has no campaign, add one: a US TEN_DLC market opened with only a brand needs a campaign.'],
    source: CHANNELS_GUIDE,
  },
};

// Used when a market has no reason code: ACTIVE has none, and a read can omit it.
export const STATUS_EXPLANATIONS: Record<string, Explanation> = {
  ACTIVE: {
    headline: 'Live',
    holder: 'nobody',
    meaning: 'The sender is live and can carry traffic. ACTIVE does not promise that the next send succeeds: a suspended account or a routing rule can still stop one.',
    steps: ['Send. Keep sends within the registered use cases.'],
    source: CHANNELS_GUIDE,
  },
  PROVISIONING: REASON_EXPLANATIONS.CHANNEL_011 as Explanation,
  PENDING_REVIEW: REASON_EXPLANATIONS.CHANNEL_009 as Explanation,
  ACTION_NEEDED: REASON_EXPLANATIONS.CHANNEL_001 as Explanation,
  INACTIVE: REASON_EXPLANATIONS.CHANNEL_008 as Explanation,
};

export function explainMarket(market: Pick<SmsMarket, 'status' | 'reason_code'> | null): Explanation {
  if (!market) {
    return {
      headline: 'No US 10DLC market yet',
      holder: 'you',
      meaning: 'The account holds no US TEN_DLC market, so it has no US sender. Sent never sends US SMS from an unregistered number.',
      steps: ['Register a brand and a campaign: open the market with POST /v3/channels/sms, country US and number_type TEN_DLC.'],
      source: CAMPAIGNS_API,
    };
  }
  const byCode = market.reason_code ? REASON_EXPLANATIONS[market.reason_code] : undefined;
  if (byCode && market.status !== 'ACTIVE') return byCode;
  const byStatus = market.status ? STATUS_EXPLANATIONS[market.status] : undefined;
  return byStatus ?? { headline: market.status ?? 'Unknown status', holder: 'nobody', meaning: 'This status is not one the docs list.', steps: ['Read the market again, or contact support.'], source: CHANNELS_GUIDE };
}

// The status of one campaign. Source: "Managing channels", campaign `status` table.
export const CAMPAIGN_EXPLANATIONS: Record<string, Explanation> = {
  ACTIVE: {
    headline: 'Approved by the carriers',
    holder: 'nobody',
    meaning: 'The carriers approved the campaign, and Sent assigns its numbers.',
    steps: ['Add numbers to the campaign with POST /v3/channels/sms/US/TEN_DLC/numbers and its campaign_id.', 'Keep your messages within the registered use cases: carriers compare them with your traffic.'],
    source: CHANNELS_GUIDE,
  },
  PENDING_REVIEW: {
    headline: 'In review',
    holder: 'registry',
    meaning: 'The campaign is with The Campaign Registry or the carriers. This includes a campaign the registry accepted that the carriers have not approved yet, and a declined campaign you corrected that Sent has yet to refile.',
    steps: ['Wait. You can change the campaign only until it is filed with TCR, and again when Sent asks for a correction.'],
    source: CHANNELS_GUIDE,
  },
  ACTION_NEEDED: {
    headline: 'Sent it back for correction',
    holder: 'you',
    meaning: 'A reviewer sent the campaign back. Correct it, and the correction goes back for review.',
    steps: ['Read the reason of the market and the email from Sent.', 'Send only the fields to change to PATCH /v3/channels/sms/US/TEN_DLC/campaigns/{campaignId}.', 'Keep volume in the same tier: a filed campaign cannot move between low and standard volume (CONFLICT_017).'],
    source: CHANNELS_GUIDE,
  },
  DECLINED: {
    headline: 'Declined by the carriers',
    holder: 'you',
    meaning: 'The carriers declined the campaign. Sent emails the details and asks for any correction needed.',
    steps: ['Read the email from Sent.', 'Contact support to have the campaign refiled after the correction. A declined campaign is a filed campaign, so the campaign API refuses a change with 409.'],
    source: CHANNELS_GUIDE,
  },
  INACTIVE: {
    headline: 'Out of service',
    holder: 'you',
    meaning: 'The campaign expired, was deactivated or was released. It stays listed, nothing can be sent under it, and it cannot be changed or given numbers (CONFLICT_020).',
    steps: ['Register the use case again with POST /v3/channels/sms/US/TEN_DLC/campaigns.', 'Name a campaign that is in service when you add numbers.'],
    source: ERROR_CATALOG,
  },
};

export function explainCampaign(campaign: Pick<Campaign, 'status' | 'inherit'>): Explanation {
  const base = (campaign.status ? CAMPAIGN_EXPLANATIONS[campaign.status] : undefined) ?? {
    headline: campaign.status ?? 'No status',
    holder: 'nobody' as const,
    meaning: 'The read carries no campaign status the docs list.',
    steps: ['Read the market again.'],
    source: CHANNELS_GUIDE,
  };
  if (campaign.inherit === true) {
    return { ...base, steps: ['This campaign belongs to your organization. Only the organization can change it.', ...base.steps.filter((step) => !step.startsWith('Send only'))] };
  }
  return base;
}

// The vetting of a brand at The Campaign Registry. Source: "Get one SMS market". The docs name the five statuses, say that carriers set throughput by the
// score and read the score of an ACTIVE vet only, and say that a vet can have no score yet.
export function explainVetting(vetting: Vetting | null | undefined): { headline: string; meaning: string } {
  if (vetting === undefined) return { headline: 'Not registered yet', meaning: 'The brand has no registration id yet, so it has no vetting. Vetting appears after the brand is registered with The Campaign Registry.' };
  if (vetting === null) return { headline: 'No vetting record', meaning: 'Sent holds no vetting record for this brand. The score is the figure US carriers set 10DLC throughput by.' };
  const score = vetting.score === null ? 'no score yet' : `a score of ${vetting.score} out of 100`;
  switch (vetting.status) {
    case 'ACTIVE':
      return { headline: vetting.score === null ? 'Vetted, no score yet' : `Vetting score ${vetting.score}`, meaning: `The vet is ACTIVE with ${score}. Carriers read the score of an ACTIVE vet, and set 10DLC throughput by it.` };
    case 'PENDING':
      return { headline: 'Vetting pending', meaning: `The vet is PENDING with ${score}. Carriers read the score of an ACTIVE vet only, so this score does not count yet.` };
    case 'UNSCORE':
      return { headline: 'Not scored', meaning: `The vet is UNSCORE with ${score}. Carriers read the score of an ACTIVE vet only.` };
    case 'FAILED':
      return { headline: 'Vetting failed', meaning: `The vet is FAILED. Carriers read the score of an ACTIVE vet only, so no score counts for this brand.` };
    case 'EXPIRED':
      return { headline: 'Vetting expired', meaning: `The vet is EXPIRED. Carriers read the score of an ACTIVE vet only, so the old score no longer counts. Its expires_at date says when it lapsed.` };
    default:
      return { headline: vetting.status ?? 'Unknown vetting status', meaning: 'The status is not one the docs list.' };
  }
}

// What a failed write means and what to change. Source: "Error Catalog", and "Managing channels" for the campaign change table.
export function explainApiError(error: SentApiError): { headline: string; steps: string[] } {
  const fields = error.details ? Object.entries(error.details).map(([field, messages]) => `${field}: ${messages.join(' ')}`) : [];
  switch (error.code) {
    case 'CONFLICT_017':
      return { headline: 'The volume tier is locked', steps: ['Keep volume within its tier: below 2,000 messages a day is low volume, 2,000 or more is standard. Submission to The Campaign Registry locks the tier.', 'To register at the other tier, add a new campaign with the volume you need.'] };
    case 'CONFLICT_020':
      return { headline: 'The campaign is out of service', steps: ['An expired, deactivated or released campaign cannot be changed or given numbers.', 'Add a new campaign with POST /v3/channels/sms/US/TEN_DLC/campaigns.'] };
    case 'RESOURCE_007':
      return { headline: 'The campaign is filed and no correction was asked for', steps: ['A campaign changes only until it is filed with TCR, and again when Sent asks for a correction. Wait for ACTION_NEEDED, or contact support.', 'A campaign you run on from your organization is the organization\u2019s to change.'] };
    case 'RESOURCE_009':
      return { headline: 'No brand for this profile', steps: ['Register a brand first, or inherit the organization\u2019s with compliance.brand set to { "inherit": true }.'] };
    case 'RESOURCE_010':
      return { headline: 'That campaign is not one of the market\u2019s campaigns', steps: ['List the campaigns and use the id from compliance.campaigns.'] };
    case 'VALIDATION_001':
      // A refusal about the state of the account (such as a campaign added before the brand is registered) carries a message and no field details.
      return { headline: 'Sent refused the request body', steps: fields.length > 0 ? fields : [error.message] };
    default:
      return { headline: error.message, steps: fields.length > 0 ? fields : error.docUrl ? [`Read ${error.docUrl}.`] : ['Read the error catalog entry for the code.'] };
  }
}
