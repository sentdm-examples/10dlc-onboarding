// The public surface of the 10DLC onboarding library. Everything here runs on Node 22 with the Sent SDK as its only dependency, and nothing in it needs Next.js.
//
//   const api = createRegistrationApi({ apiKey, allowWrites: false });      reads only
//   const board = await buildBoard(api);                                     every profile and market with its status explained
//   const spec = tenDlcSpec(await api.getComplianceCatalog('US'));           the rules, from the compliance catalog
//   const result = validateCampaign(draft, spec);                            what Sent would refuse and what reviewers look for

export { buildBoard, type Board, type BoardRow, type CampaignRow, campaignRow, readMarketRow, sortRows } from './board';
export { compileRegex, fieldByKey, findNumberType, parseCatalog, type TenDlcSpec, tenDlcSpec } from './catalog';
export { buildChecklist, type Checklist, type ChecklistGroup, type ChecklistItem, describeRules } from './checklist';
export { ConfigError, SentApiError, WritesDisabledError } from './errors';
export { isTenDlcEvent, parseChannelEvent, redactEvent } from './events';
export { CAMPAIGN_EXPLANATIONS, explainApiError, explainCampaign, explainMarket, explainVetting, type Explanation, type Holder, REASON_EXPLANATIONS, STATUS_EXPLANATIONS } from './explain';
export { catalogFacts, COST_FACTS, type Fact, formatTerm, type LiveFacts, TIME_FACTS } from './facts';
export {
  applyChannelEvent,
  CAMPAIGN_TRANSITIONS,
  CHANNEL_TRANSITIONS,
  campaignEditability,
  diffMarket,
  type Editability,
  EVENT_INFO,
  initialState,
  isDocumentedMove,
  type MarketState,
  type Stage,
  type StageInfo,
  type StatusChange,
  stageOf,
  type TimelineEntry,
} from './lifecycle';
export { changedCampaignFields, type FixPlan, fixCampaign, planCampaignFix, type RegisterInput, registerTenDlc, ValidationFailed } from './onboard';
export { type WaitOptions, type WatchOptions, waitForStatus, watchMarket } from './poll';
export { buildOpenMarketBody, curlOf, INHERIT_BODY, normalizeBrand, normalizeCampaign, type OpenMarketBody, type PreviewRequest, previewRequest } from './requests';
export { createRegistrationApi, type OpenMarketRequest, type RegistrationApi, type RegistrationApiOptions, toSentApiError, type WriteOptions } from './sent-client';
export { DEFAULT_TOLERANCE_SECONDS, readWebhookHeaders, signPayload, type VerifyResult, verifyWebhook } from './signature';
export { createMemoryStore, type EventStore, type StoredEvent } from './store';
export * from './types';
export {
  type BrandDraft,
  type CampaignDraft,
  campaignTier,
  DEFAULT_SPEC,
  DERIVED_USE_CASES,
  hasErrors,
  type Issue,
  issuesFor,
  MAX_SAMPLES,
  MAX_USE_CASES,
  STANDARD_TIER_FROM,
  type Severity,
  tierOf,
  type ValidationResult,
  validateBrand,
  validateCampaign,
  type VolumeTier,
  volumeOf,
} from './validate';
export { BRAND_FIELDS, CAMPAIGN_FIELDS, type Draft, emptyDraft, sampleDraft, STEPS, type StepId, issuesByStep, stepOf } from './wizard';
export { addCampaignToMarket } from './onboard';
export { createLimiter, type Limiter } from './rate-limiter';
export { receiveWebhook, type WebhookDeps } from './webhook';
