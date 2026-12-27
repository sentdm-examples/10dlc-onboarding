import type { BrandDraft, CampaignDraft } from './validate';
import type { UseCaseEntry } from './types';

// Turns what a person typed into the body Sent takes, and shows that body as a curl command. The shapes are those of "Managing channels", "Add the market" and
// "Add a campaign to a market": `POST /v3/channels/sms` carries `compliance.brand` and `compliance.campaign`, and `POST /v3/channels/sms/US/TEN_DLC/campaigns`
// carries the campaign fields at the top level, with `volume` as a string.

const trim = (value: unknown): string => (typeof value === 'string' ? value.trim() : typeof value === 'number' ? String(value) : '');

export function normalizeBrand(brand: BrandDraft): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(brand)) {
    const clean = trim(value);
    if (clean !== '') out[key] = clean;
  }
  return out;
}

export function normalizeUseCases(cases: readonly UseCaseEntry[] | undefined): UseCaseEntry[] {
  return (cases ?? []).map((entry) => ({ use_case: trim(entry.use_case), sample_messages: (entry.sample_messages ?? []).map(trim).filter((sample) => sample !== '') }));
}

// The campaign fields at the top level. Empty fields are left out, and so is nothing else: Sent names each missing field in its answer.
export function normalizeCampaign(campaign: CampaignDraft): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(campaign)) {
    if (key === 'use_cases') {
      if (Array.isArray(value)) out.use_cases = normalizeUseCases(value as UseCaseEntry[]);
    } else {
      const clean = trim(value);
      if (clean !== '') out[key] = clean;
    }
  }
  return out;
}

export interface OpenMarketBody {
  country: 'US';
  number_type: 'TEN_DLC';
  compliance: { brand: Record<string, unknown>; campaign?: Record<string, unknown> };
}

// The body of POST /v3/channels/sms for a US TEN_DLC market with its own brand and campaign. For a Sender Profile that runs on the organization's registration,
// send `{ brand: { inherit: true }, campaign: { inherit: true } }` instead.
export function buildOpenMarketBody(input: { brand: BrandDraft; campaign?: CampaignDraft }): OpenMarketBody {
  return {
    country: 'US',
    number_type: 'TEN_DLC',
    compliance: { brand: normalizeBrand(input.brand), ...(input.campaign ? { campaign: normalizeCampaign(input.campaign) } : {}) },
  };
}

export const INHERIT_BODY = { country: 'US', number_type: 'TEN_DLC', compliance: { brand: { inherit: true }, campaign: { inherit: true } } } as const;

export interface PreviewRequest {
  method: 'POST' | 'PATCH';
  path: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

// The request as it would be sent, with `sandbox: true` so that copying it into a terminal asks Sent to validate and apply nothing. The key is never in it.
export function previewRequest(input: { method: 'POST' | 'PATCH'; path: string; body: Record<string, unknown>; profileId?: string; idempotencyKey: string; sandbox?: boolean }): PreviewRequest {
  const headers: Record<string, string> = { 'x-api-key': '$SENT_DM_API_KEY', 'Content-Type': 'application/json', 'Idempotency-Key': input.idempotencyKey };
  if (input.profileId) headers['x-profile-id'] = input.profileId;
  return { method: input.method, path: input.path, headers, body: input.sandbox === false ? input.body : { sandbox: true, ...input.body } };
}

const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

export function curlOf(request: PreviewRequest, baseUrl = 'https://api.sent.dm'): string {
  const headers = Object.entries(request.headers).map(([name, value]) => `  -H ${shellQuote(`${name}: ${value}`)}`.replace("'x-api-key: $SENT_DM_API_KEY'", '"x-api-key: $SENT_DM_API_KEY"'));
  return [`curl -X ${request.method} ${shellQuote(`${baseUrl}${request.path}`)}`, ...headers, `  -d ${shellQuote(JSON.stringify(request.body, null, 2))}`].join(' \\\n');
}
