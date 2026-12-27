import { campaignEditability } from './lifecycle';
import { buildOpenMarketBody, normalizeCampaign } from './requests';
import type { RegistrationApi } from './sent-client';
import type { Campaign, SmsMarket, UseCaseEntry } from './types';
import type { TenDlcSpec } from './catalog';
import { type BrandDraft, type CampaignDraft, DEFAULT_SPEC, hasErrors, type Issue, tierOf, validateBrand, validateCampaign, volumeOf } from './validate';

// The two writes of an onboarding: open the US TEN_DLC market with a brand and a campaign, and correct a campaign that came back as ACTION_NEEDED. Each checks the
// input against the compliance catalog first, so a request Sent is certain to refuse never leaves the process, and each sends an idempotency key, so a retry after a
// lost answer cannot register twice.

export class ValidationFailed extends Error {
  readonly issues: Issue[];
  constructor(issues: Issue[]) {
    super(`The registration has ${issues.filter((entry) => entry.severity === 'error').length} errors. Fix them before sending.`);
    this.name = 'ValidationFailed';
    this.issues = issues;
  }
}

export interface RegisterInput {
  brand: BrandDraft;
  campaign: CampaignDraft;
  // A sender profile to register for (the x-profile-id header of an organization key).
  profileId?: string;
  idempotencyKey: string;
  spec?: TenDlcSpec;
}

// Opens the US TEN_DLC market with its own brand and campaign. The brand is registered for review, and the campaign goes with it in the same call.
export async function registerTenDlc(api: RegistrationApi, input: RegisterInput): Promise<{ market: SmsMarket; issues: Issue[] }> {
  const spec = input.spec ?? DEFAULT_SPEC;
  const brand = validateBrand(input.brand, spec);
  const campaign = validateCampaign(input.campaign, spec, { brandName: input.brand.business_name?.trim() ?? '' });
  const issues = [...brand.issues, ...campaign.issues];
  if (hasErrors(issues)) throw new ValidationFailed(issues);
  const body = buildOpenMarketBody({ brand: input.brand, campaign: input.campaign });
  const market = await api.openMarket({ country: body.country, numberType: body.number_type, compliance: body.compliance, profileId: input.profileId, idempotencyKey: input.idempotencyKey });
  return { market, issues };
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

// The fields of `edited` that differ from `existing`, at the top level. Sent takes only the fields to change: "a field you leave out keeps its value", and lists
// are replaced in full, so `use_cases` is sent whole when any sample changes.
export function changedCampaignFields(existing: Campaign, edited: CampaignDraft): Record<string, unknown> {
  const wanted = normalizeCampaign(edited);
  const changes: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(wanted)) {
    const before = (existing as Record<string, unknown>)[key];
    if (key === 'use_cases') {
      const current = ((before as UseCaseEntry[] | undefined) ?? []).map((entry) => ({ use_case: entry.use_case, sample_messages: entry.sample_messages }));
      if (!same(current, value)) changes[key] = value;
    } else if (String(before ?? '') !== String(value)) {
      changes[key] = value;
    }
  }
  return changes;
}

export interface FixInput {
  campaignId: string;
  profileId?: string;
  edited: CampaignDraft;
  idempotencyKey: string;
  spec?: TenDlcSpec;
  brandName?: string;
}

export interface FixPlan {
  changes: Record<string, unknown>;
  issues: Issue[];
}

// What a correction would send, and what is wrong with it, without sending. A campaign changes only until it is filed and again when Sent asks for a correction, and
// "a change between low and high volume once it is registered" is refused (CONFLICT_017), so a tier move is an error here for a campaign Sent sent back, and a warning
// for one that is still in review.
export function planCampaignFix(existing: Campaign, edited: CampaignDraft, options: { spec?: TenDlcSpec; brandName?: string } = {}): FixPlan {
  const merged: CampaignDraft = { ...(existing as CampaignDraft), ...edited };
  const validated = validateCampaign(merged, options.spec ?? DEFAULT_SPEC, { brandName: options.brandName });
  const issues = [...validated.issues];
  const changes = changedCampaignFields(existing, edited);
  const before = volumeOf(existing.volume);
  const after = volumeOf(merged.volume);
  if ('volume' in changes && before !== null && after !== null && tierOf(before) !== tierOf(after)) {
    const severity = existing.status === 'ACTION_NEEDED' ? 'error' : 'warning';
    issues.push({
      path: 'campaign.volume',
      severity,
      code: 'tier_locked',
      message: `The volume would move the campaign from ${tierOf(before)} to ${tierOf(after)} volume, and filing with The Campaign Registry locks the tier.`,
      fix: `Keep the volume ${tierOf(before) === 'low' ? 'below 2,000' : 'at 2,000 or more'} a day. To register at the other tier, add a new campaign.`,
      source: 'error-catalog CONFLICT_017',
    });
  }
  const editable = campaignEditability(existing);
  if (editable.editable === 'no') {
    issues.push({ path: 'campaign', severity: 'error', code: 'not_editable', message: editable.why, fix: 'Read the status of the campaign and follow its steps.', source: 'managing-channels' });
  }
  return { changes, issues };
}

// Sends only the changed fields to PATCH /v3/channels/sms/US/TEN_DLC/campaigns/{campaignId}. A correction sends the campaign back for review.
export async function fixCampaign(api: RegistrationApi, existing: Campaign, input: FixInput): Promise<{ market: SmsMarket; issues: Issue[]; changes: Record<string, unknown> }> {
  const plan = planCampaignFix(existing, input.edited, { spec: input.spec, brandName: input.brandName });
  if (hasErrors(plan.issues)) throw new ValidationFailed(plan.issues);
  if (Object.keys(plan.changes).length === 0) throw new ValidationFailed([{ path: 'campaign', severity: 'error', code: 'no_change', message: 'Nothing changed, so there is nothing to send.', fix: 'Edit at least one field.', source: 'managing-channels' }]);
  const market = await api.patchCampaign(input.campaignId, plan.changes, { profileId: input.profileId, idempotencyKey: input.idempotencyKey });
  return { market, issues: plan.issues, changes: plan.changes };
}

// Adds a campaign to a US TEN_DLC market that already holds a brand: `POST /v3/channels/sms/US/TEN_DLC/campaigns` takes the campaign fields at the top level. The campaign
// goes for review, comes without numbers, and each accepted creation adds a campaign, charged on submission.
export async function addCampaignToMarket(api: RegistrationApi, input: { campaign: CampaignDraft; brandName?: string; profileId?: string; idempotencyKey: string; spec?: TenDlcSpec }): Promise<{ market: SmsMarket; issues: Issue[] }> {
  const validated = validateCampaign(input.campaign, input.spec ?? DEFAULT_SPEC, { brandName: input.brandName });
  if (hasErrors(validated.issues)) throw new ValidationFailed(validated.issues);
  const market = await api.addCampaign(normalizeCampaign(input.campaign), { profileId: input.profileId, idempotencyKey: input.idempotencyKey });
  return { market, issues: validated.issues };
}
