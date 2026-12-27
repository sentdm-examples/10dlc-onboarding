// The shapes of Sent's v3 API that this repository reads and writes, taken from the Sent docs (https://docs.sent.dm) and from read only
// calls to a real account. Fields the docs mark as free form (`[key: string]: unknown`) are typed as optional members here.

// The status of a channel, which for SMS is one market (a country and a sender type). Source: "Managing channels", "Status lives on the channel".
export const CHANNEL_STATUSES = ['PROVISIONING', 'ACTION_NEEDED', 'PENDING_REVIEW', 'ACTIVE', 'INACTIVE'] as const;
export type ChannelStatus = (typeof CHANNEL_STATUSES)[number];

// The status of one campaign of a US TEN_DLC market. Source: "List the campaigns of the US 10DLC market".
export const CAMPAIGN_STATUSES = ['ACTIVE', 'PENDING_REVIEW', 'ACTION_NEEDED', 'DECLINED', 'INACTIVE'] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

// The status of a brand's external vetting at The Campaign Registry. Source: "Get one SMS market", `compliance.brand.vetting`.
export const VETTING_STATUSES = ['PENDING', 'UNSCORE', 'ACTIVE', 'FAILED', 'EXPIRED'] as const;
export type VettingStatus = (typeof VETTING_STATUSES)[number];

export const REASON_CODES = ['CHANNEL_001', 'CHANNEL_002', 'CHANNEL_003', 'CHANNEL_004', 'CHANNEL_005', 'CHANNEL_006', 'CHANNEL_007', 'CHANNEL_008', 'CHANNEL_009', 'CHANNEL_010', 'CHANNEL_011'] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

export interface Vetting {
  // 0 to 100, the figure US carriers set 10DLC throughput by. Null for a vet that has none yet.
  score: number | null;
  status: string | null;
  vetted_at?: string | null;
  expires_at?: string | null;
}

export interface BrandFields {
  legal_name: string;
  business_name: string;
  tax_id: string;
  tax_id_type: string;
  ein_issuing_country: string;
  entity_type: string;
  street: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
  website: string;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
}

export interface Brand extends Partial<BrandFields> {
  // Read only. Present once the brand is registered.
  id?: string;
  // True when the market runs on the organization's brand.
  inherit?: boolean | null;
  // Read only. Null while Sent holds no vetting record, absent until the brand is registered.
  vetting?: Vetting | null;
}

export interface UseCaseEntry {
  use_case: string;
  sample_messages: string[];
}

export interface CampaignFields {
  description: string;
  message_flow: string;
  use_cases: UseCaseEntry[];
  opt_in_message: string;
  opt_out_message: string;
  help_message: string;
  opt_in_keywords: string;
  opt_out_keywords: string;
  help_keywords: string;
  privacy_policy_link: string;
  terms_and_conditions_link: string;
  // A positive whole number of messages per day, as a string.
  volume: string;
}

export interface Campaign extends Partial<CampaignFields> {
  id?: string;
  inherit?: boolean | null;
  status?: string | null;
}

export interface MarketNumber {
  sender_id?: string | null;
  sender_value?: string | null;
  area_code?: string | null;
  status?: string | null;
  campaign_id?: string | null;
}

export interface MarketDocument {
  key?: string;
  file_name?: string | null;
  document_id?: string | null;
}

export interface MarketCompliance {
  brand?: Brand | null;
  // The legacy single campaign, without an id.
  campaign?: Campaign | null;
  campaigns?: Campaign[] | null;
  documents?: MarketDocument[] | null;
  [key: string]: unknown;
}

export interface SmsMarket {
  country?: string | null;
  // Null while Sent is still setting the market up (seen on a real read).
  number_type?: string | null;
  numbers?: MarketNumber[];
  status?: string | null;
  reason_code?: string | null;
  reason?: string | null;
  compliance?: MarketCompliance | null;
}

export interface SenderProfile {
  id: string;
  name?: string | null;
  short_name?: string | null;
  description?: string | null;
  organization_id?: number | string | null;
  notifications?: string | null;
  billing?: { inherit?: boolean | null } | null;
  created_at?: string | null;
  channels?: { sms?: SmsMarket[] | null; whatsapp?: unknown; rcs?: unknown; mms?: unknown[]; voice?: unknown[] } | null;
  compliance?: MarketCompliance | null;
}

export interface Pagination {
  page?: number;
  page_size?: number;
  total_count?: number;
  total_pages?: number;
  has_more?: boolean;
}

export interface SenderProfilePage {
  profiles: SenderProfile[];
  pagination: Pagination;
}

export interface ChannelsState {
  customer_id?: string | null;
  sms?: SmsMarket[];
  whatsapp?: unknown;
  rcs?: unknown;
  mms?: unknown[];
  voice?: unknown[];
}

export type FieldType = 'TEXT' | 'TEXTAREA' | 'NUMBER' | 'EMAIL' | 'PHONE' | 'URL' | 'DATE' | 'SELECT' | 'MULTI_SELECT' | 'CHECKBOX' | 'OBJECT' | 'LIST';

// One entry of `compliance` in GET /v3/channels/{channel}/{country}/compliance.
export interface FieldSpec {
  key: string;
  type: FieldType | string;
  required: boolean;
  regex: string | null;
  regexMessage: string | null;
  minLength: number | null;
  maxLength: number | null;
  options: string[];
  // For an OBJECT or a LIST of groups, the members. A LIST of strings has none.
  fields: FieldSpec[];
}

export interface FeeEntry {
  name?: string;
  amount?: number;
  period?: string;
  interval?: number | null;
  charge_on?: string;
}

export interface TermEntry {
  name?: string;
  value?: number | null;
  max_value?: number | null;
  unit?: string;
}

// A file a market asks for, from `compliance.documents` of the catalog.
export interface DocumentSpec {
  key: string;
  name: string;
  description: string;
  required: boolean;
  acceptedFormats: string[];
  hasTemplate: boolean;
}

export interface NumberTypeEntry {
  type: string;
  capabilities: string[];
  twoWay: boolean;
  senderIdRegex: string | null;
  fees: FeeEntry[];
  terms: TermEntry[];
  eta: TermEntry | null;
  // The compliance members, in the order the catalog lists them, without the documents.
  compliance: FieldSpec[];
  documents: DocumentSpec[];
}

export interface ComplianceCatalog {
  channel: string;
  country: string;
  numberTypes: NumberTypeEntry[];
}

export type ChannelEventName = 'channel.submitted' | 'channel.changes_requested' | 'channel.approved' | 'channel.rejected' | 'channel.activated' | 'channel.deactivated' | 'channel.removed';

// The body of a `channel` webhook. Source: "Events Reference", `channel`.
export interface ChannelEvent {
  event: string;
  timestamp: string;
  requestId: string | null;
  channel: string;
  status: string | null;
  accountId: string | null;
  country: string | null;
  numberType: string | null;
  senderValue: string | null;
  reasonCode: string | null;
  reason: string | null;
  updatedAt: string | null;
  compliance: MarketCompliance | null;
}
