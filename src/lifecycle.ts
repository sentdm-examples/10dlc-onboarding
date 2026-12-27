import { explainMarket } from './explain';
import type { Campaign, CampaignStatus, ChannelEvent, ChannelStatus, SmsMarket } from './types';

// The onboarding of a US 10DLC market as a state machine. The states are the statuses the docs define, and the stage is what a person should
// understand from them: who holds the registration and what happens next.
//
// Status lives on the market, never on the brand or the profile ("Managing channels"). The campaigns of the market have a status of their own.
// The market's status follows its campaigns: if every campaign is declined and none is approved or under review, the market reads ACTION_NEEDED with
// CHANNEL_003, and if one is still under review it reads PENDING_REVIEW.

export type Stage =
  | 'not_started'
  | 'setting_up'
  | 'needs_information'
  | 'needs_correction'
  | 'rejected'
  | 'suspended'
  | 'setup_failed'
  | 'in_review'
  | 'acquiring_number'
  | 'live'
  | 'lapsed';

export interface StageInfo {
  stage: Stage;
  label: string;
  // Whether the next move is yours, someone else's, or none is needed.
  waitingOn: 'you' | 'sent' | 'registry' | 'nobody';
  // True when US sends can leave the account.
  canSend: boolean;
}

const STAGES: Record<Stage, Omit<StageInfo, 'stage'>> = {
  not_started: { label: 'Not started', waitingOn: 'you', canSend: false },
  setting_up: { label: 'Sent is setting it up', waitingOn: 'sent', canSend: false },
  needs_information: { label: 'Information needed', waitingOn: 'you', canSend: false },
  needs_correction: { label: 'Correction needed', waitingOn: 'you', canSend: false },
  rejected: { label: 'Rejected', waitingOn: 'you', canSend: false },
  suspended: { label: 'Suspended', waitingOn: 'sent', canSend: false },
  setup_failed: { label: 'Setup failed', waitingOn: 'sent', canSend: false },
  in_review: { label: 'In review', waitingOn: 'registry', canSend: false },
  acquiring_number: { label: 'Getting a number', waitingOn: 'sent', canSend: false },
  live: { label: 'Live', waitingOn: 'nobody', canSend: true },
  lapsed: { label: 'No sender', waitingOn: 'sent', canSend: false },
};

const info = (stage: Stage): StageInfo => ({ stage, ...STAGES[stage] });

// The stage of a market from its status and reason code. A market the account does not hold is `not_started`. A reason code the docs do not list falls
// back to the status.
export function stageOf(market: Pick<SmsMarket, 'status' | 'reason_code'> | null): StageInfo {
  if (!market) return info('not_started');
  switch (market.status) {
    case 'ACTIVE':
      return info('live');
    case 'INACTIVE':
      return info('lapsed');
    case 'PENDING_REVIEW':
      return info('in_review');
    case 'PROVISIONING':
      return info(market.reason_code === 'CHANNEL_010' ? 'acquiring_number' : 'setting_up');
    case 'ACTION_NEEDED':
      switch (market.reason_code) {
        case 'CHANNEL_002':
          return info('needs_correction');
        case 'CHANNEL_003':
          return info('rejected');
        case 'CHANNEL_004':
          return info('suspended');
        case 'CHANNEL_005':
          return info('setup_failed');
        default:
          return info('needs_information');
      }
    default:
      return info('setting_up');
  }
}

// The statuses a market is documented to move to from each status. Sources: "Events Reference" (Channel statuses and sub-types) and "Managing channels".
//   PROVISIONING   registration assembled and filed (PENDING_REVIEW), asked for something (ACTION_NEEDED), or a market that registers with nobody goes live
//   PENDING_REVIEW "Their answer moves it to ACTIVE or back to ACTION_NEEDED"; an approved campaign puts it in PROVISIONING while a number is acquired
//   ACTION_NEEDED  a correction "sends it back for review"
//   ACTIVE         can lose its sender. A resubmission arrives as channel.submitted carrying ACTIVE, so ACTIVE can also stay ACTIVE
//   INACTIVE       no documented way back by itself: support restores it or a new sender is requested
export const CHANNEL_TRANSITIONS: Record<ChannelStatus, readonly ChannelStatus[]> = {
  PROVISIONING: ['PENDING_REVIEW', 'ACTION_NEEDED', 'ACTIVE'],
  PENDING_REVIEW: ['ACTIVE', 'ACTION_NEEDED', 'PROVISIONING'],
  ACTION_NEEDED: ['PENDING_REVIEW', 'PROVISIONING'],
  ACTIVE: ['INACTIVE', 'ACTIVE'],
  INACTIVE: ['PROVISIONING'],
};

export const CAMPAIGN_TRANSITIONS: Record<CampaignStatus, readonly CampaignStatus[]> = {
  PENDING_REVIEW: ['ACTIVE', 'ACTION_NEEDED', 'DECLINED'],
  ACTION_NEEDED: ['PENDING_REVIEW'],
  DECLINED: ['PENDING_REVIEW'],
  ACTIVE: ['INACTIVE'],
  INACTIVE: [],
};

export const isDocumentedMove = (from: string | null, to: string | null): boolean => {
  if (!from || !to || from === to) return true;
  const allowed = CHANNEL_TRANSITIONS[from as ChannelStatus];
  return allowed ? allowed.includes(to as ChannelStatus) : false;
};

export interface EventInfo {
  label: string;
  meaning: string;
}

// The sub-types of the `channel` event. Source: "Events Reference", Channel sub-types.
export const EVENT_INFO: Record<string, EventInfo> = {
  'channel.submitted': { label: 'Filed', meaning: 'The request is filed and it is with Sent or a registry. It fires for a first filing and for a resubmission.' },
  'channel.changes_requested': { label: 'Changes requested', meaning: 'Something needs correcting before the market can go forward, and nothing progresses until you act.' },
  'channel.approved': { label: 'Approved', meaning: 'The verdict is in and the sender is being acquired. For a 10DLC market this fires once the carriers elect the campaign. It cannot send until channel.activated.' },
  'channel.rejected': { label: 'Rejected', meaning: 'The market\u2019s sender was turned down before it ever went live, because The Campaign Registry rejected its campaign or a sender still being set up was withdrawn.' },
  'channel.activated': { label: 'Live', meaning: 'The sender is live and the market can carry traffic.' },
  'channel.deactivated': { label: 'Stopped', meaning: 'The sender stopped working: its number went back to the pool, its campaign lapsed, or Sent switched it off.' },
  'channel.removed': { label: 'Removed', meaning: 'Sent removed a sender that had been approved, for example at your request. Request a new one to send in this market again.' },
};

export interface MarketState {
  status: string | null;
  reasonCode: string | null;
  reason: string | null;
  stage: StageInfo;
  updatedAt: string | null;
  // Every change that was applied, oldest first.
  history: TimelineEntry[];
}

export interface TimelineEntry {
  at: string;
  event: string;
  status: string | null;
  reasonCode: string | null;
  reason: string | null;
  label: string;
  // False when the docs list no move from the previous status to this one. The status is applied anyway, because Sent's answer is the truth.
  documented: boolean;
}

export function initialState(market: SmsMarket | null): MarketState {
  return {
    status: market?.status ?? null,
    reasonCode: market?.reason_code ?? null,
    reason: market?.reason ?? null,
    stage: stageOf(market),
    updatedAt: null,
    history: [],
  };
}

// Applies one `channel` webhook to the state of its market. The status comes from `payload.status` and the event names what happened: the docs say they move
// independently (a resubmission against a live market is channel.submitted carrying ACTIVE), so the machine routes on the event for the timeline and reads the status
// for the state. An event older than the last one applied is ignored, so a late delivery cannot take the market back.
export function applyChannelEvent(state: MarketState, event: ChannelEvent): MarketState {
  const when = event.updatedAt ?? event.timestamp;
  if (state.updatedAt && Date.parse(when) < Date.parse(state.updatedAt)) return state;
  const status = event.status ?? state.status;
  const market = { status, reason_code: event.reasonCode, reason: event.reason };
  const entry: TimelineEntry = {
    at: when,
    event: event.event,
    status,
    reasonCode: event.reasonCode,
    reason: event.reason,
    label: EVENT_INFO[event.event]?.label ?? event.event,
    documented: isDocumentedMove(state.status, status),
  };
  return { status, reasonCode: event.reasonCode, reason: event.reason, stage: stageOf(market), updatedAt: when, history: [...state.history, entry] };
}

export interface StatusChange {
  kind: 'market' | 'campaign';
  // The campaign id for a campaign.
  id: string | null;
  from: string | null;
  to: string | null;
  reasonCode?: string | null;
  summary: string;
}

// What changed between two reads of a market: its status, its reason code and the status of each campaign. The poller reports these.
export function diffMarket(before: SmsMarket | null, after: SmsMarket | null): StatusChange[] {
  const changes: StatusChange[] = [];
  const from = before?.status ?? null;
  const to = after?.status ?? null;
  if (from !== to || (before?.reason_code ?? null) !== (after?.reason_code ?? null)) {
    changes.push({ kind: 'market', id: null, from, to, reasonCode: after?.reason_code ?? null, summary: `The market went from ${from ?? 'not held'} to ${to ?? 'not held'}: ${explainMarket(after).headline}.` });
  }
  const earlier = new Map((before?.compliance?.campaigns ?? []).map((campaign) => [campaign.id ?? '', campaign.status ?? null]));
  for (const campaign of after?.compliance?.campaigns ?? []) {
    const id = campaign.id ?? '';
    const was = earlier.get(id) ?? null;
    if (was !== (campaign.status ?? null)) {
      changes.push({ kind: 'campaign', id: id || null, from: was, to: campaign.status ?? null, summary: `The campaign went from ${was ?? 'new'} to ${campaign.status ?? 'no status'}.` });
    }
  }
  return changes;
}

export type Editable = 'yes' | 'maybe' | 'no';

export interface Editability {
  editable: Editable;
  why: string;
}

// Whether a campaign can be changed. "A campaign can be changed until it is filed with TCR, and again when Sent asks you to correct it; that correction sends
// it back for review." (Managing channels). The status alone cannot say whether a PENDING_REVIEW campaign is filed yet, so that one is `maybe`: Sent answers
// 409 RESOURCE_007 when it is filed.
export function campaignEditability(campaign: Pick<Campaign, 'status' | 'inherit'>): Editability {
  if (campaign.inherit === true) return { editable: 'no', why: 'This campaign is your organization\u2019s. Only the organization can change it.' };
  switch (campaign.status) {
    case 'ACTION_NEEDED':
      return { editable: 'yes', why: 'Sent asked for a correction. Sending it puts the campaign back in review.' };
    case 'PENDING_REVIEW':
      return { editable: 'maybe', why: 'A campaign can change until it is filed with The Campaign Registry. If Sent already filed it, the change is refused with 409.' };
    case 'DECLINED':
      return { editable: 'no', why: 'The carriers declined it. Contact support to have it refiled after the correction.' };
    case 'INACTIVE':
      return { editable: 'no', why: 'It is out of service. Add a new campaign instead.' };
    case 'ACTIVE':
      return { editable: 'no', why: 'The carriers approved it, so it is filed. A filed campaign changes only when Sent asks for a correction.' };
    default:
      return { editable: 'maybe', why: 'The read carries no status for this campaign.' };
  }
}
