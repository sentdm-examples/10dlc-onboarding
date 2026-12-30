import { randomUUID } from 'node:crypto';
import { buildBoard, type Board, marketRow, readMarketRow } from './board';
import { parseCatalog, type TenDlcSpec, tenDlcSpec } from './catalog';
import { GB_CATALOG_DATA, US_CATALOG_DATA } from './catalog-fixtures';
import { buildChecklist } from './checklist';
import { clientAddress, HttpError, json, readJson, sameOrigin } from './http';
import { explainApiError } from './explain';
import { applyChannelEvent, initialState, type MarketState } from './lifecycle';
import { SentApiError, WritesDisabledError } from './errors';
import { catalogFacts, COST_FACTS, TIME_FACTS } from './facts';
import { addCampaignToMarket, fixCampaign, planCampaignFix, registerTenDlc, ValidationFailed } from './onboard';
import { buildOpenMarketBody, curlOf, previewRequest } from './requests';
import type { Runtime } from './runtime';
import { samePassword } from './sessions';
import type { RegistrationApi } from './sent-client';
import type { Campaign, ChannelEvent, ComplianceCatalog, SenderProfile, SmsMarket } from './types';
import { campaignTier, DEFAULT_SPEC, validateBrand, validateCampaign, type BrandDraft, type CampaignDraft } from './validate';
import { USE_CASE_HELP } from './wizard';

// The route table. Every route names its access here and nowhere else: `public` routes need no session, `protected` routes need one when a password is set, and a route with
// `write: true` is refused unless the console runs against the offline mock of Sent. tests/api.test.ts walks this table and proves each rule.

type Access = 'public' | 'protected';

interface Ctx {
  rt: Runtime;
  req: Request;
  url: URL;
  params: string[];
}

interface Route {
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  pattern: RegExp;
  access: Access;
  limit: 'read' | 'write' | 'signIn';
  write?: boolean;
  handler: (ctx: Ctx) => Promise<Response>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_TEXT = 5000;

function badRequest(message: string): never {
  throw new HttpError(400, message);
}

function profileOf(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !UUID.test(value)) return badRequest('profileId must be a sender profile id.');
  return value;
}

function text(value: unknown, name: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string' || value.length > MAX_TEXT) return badRequest(`${name} must be text of at most ${MAX_TEXT} characters.`);
  return value;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function idempotencyKeyOf(value: unknown, fallback: () => string): string {
  if (value === undefined || value === null) return fallback();
  if (typeof value !== 'string' || value.length > MAX_TEXT || value.trim().length === 0 || hasControlChar(value)) {
    return badRequest('idempotencyKey must be text without line breaks or other control characters, and not empty.');
  }
  return value;
}

function brandOf(value: unknown): BrandDraft {
  if (value === undefined) return {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return badRequest('brand must be an object.');
  const out: BrandDraft = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!/^[a-z_]{1,40}$/.test(key)) return badRequest('brand has a field name that is not allowed.');
    const clean = text(entry, `brand.${key}`);
    if (clean !== undefined) out[key] = clean;
  }
  return out;
}

const CAMPAIGN_KEYS = new Set(['description', 'message_flow', 'use_cases', 'opt_in_message', 'opt_out_message', 'help_message', 'opt_in_keywords', 'opt_out_keywords', 'help_keywords', 'privacy_policy_link', 'terms_and_conditions_link', 'volume']);

function campaignOf(value: unknown): CampaignDraft {
  if (value === undefined) return {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return badRequest('campaign must be an object.');
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (!CAMPAIGN_KEYS.has(key)) return badRequest(`campaign.${key} is not a campaign field.`);
    if (key === 'use_cases') {
      if (!Array.isArray(entry) || entry.length > 10) return badRequest('campaign.use_cases must be a list of at most 10 entries.');
      out.use_cases = entry.map((item: unknown) => {
        const record = typeof item === 'object' && item !== null ? (item as Record<string, unknown>) : {};
        const samples = Array.isArray(record.sample_messages) ? record.sample_messages : [];
        if (samples.length > 10) return badRequest('A use case has too many sample messages.');
        return { use_case: text(record.use_case, 'use_case') ?? '', sample_messages: samples.map((sample) => text(sample, 'sample message') ?? '') };
      });
    } else if (key === 'volume' && typeof entry === 'number') {
      out.volume = String(entry);
    } else {
      const clean = text(entry, `campaign.${key}`);
      if (clean !== undefined) out[key] = clean;
    }
  }
  return out as CampaignDraft;
}

const bundled = (country: string): ComplianceCatalog => parseCatalog(country === 'US' ? US_CATALOG_DATA : country === 'GB' ? GB_CATALOG_DATA : { channel: 'sms', country, number_types: [] });

const cached = new Map<string, { at: number; value: Promise<unknown> }>();
function remember<T>(key: string, ms: number, load: () => Promise<T>): Promise<T> {
  const hit = cached.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value as Promise<T>;
  const value = load();
  cached.set(key, { at: Date.now(), value });
  value.catch(() => cached.delete(key));
  return value;
}

export interface SessionInfo {
  name: string;
  mode: string;
  writes: boolean;
  readOnly: boolean;
  sandbox: boolean;
  // True when a real key may write and every write is a sandbox write: Sent validates it and applies nothing.
  sandboxWrites: boolean;
  authRequired: boolean;
  signedIn: boolean;
  locked: boolean;
  mockControls: boolean;
  store: string;
  webhookConfigured: boolean;
  webhookUrl: string | null;
}

// A live key on a server in production, with no password, would show an account to anyone who finds the address.
const isLocked = (rt: Runtime): boolean => rt.config.mode === 'live' && rt.config.consolePassword === '' && process.env.NODE_ENV === 'production';

function sessionInfo(rt: Runtime, req: Request): SessionInfo {
  const authRequired = rt.sessions !== null;
  return {
    name: rt.config.consoleName,
    mode: rt.config.mode,
    writes: rt.writesAllowed,
    readOnly: !rt.writesAllowed,
    sandbox: rt.config.sandbox,
    sandboxWrites: rt.sandboxOnly,
    authRequired,
    signedIn: !authRequired || rt.sessions?.valid(req.headers.get('cookie'), Date.now()) === true,
    locked: isLocked(rt),
    mockControls: rt.mockControl !== null && rt.writesAllowed,
    store: rt.store.kind,
    webhookConfigured: rt.config.webhookSecrets.length > 0,
    webhookUrl: rt.config.publicBaseUrl ? `${rt.config.publicBaseUrl}/webhooks/sent` : null,
  };
}

const sentError = (error: SentApiError): Response => {
  const explained = explainApiError(error);
  return json({ error: error.code ?? 'sent_error', message: error.message, headline: explained.headline, steps: explained.steps, requestId: error.requestId }, error.status && error.status >= 400 && error.status < 500 ? error.status : 502);
};

function need<T>(value: T | null, rt: Runtime): T {
  if (value === null) throw new HttpError(409, rt.config.mode === 'unconfigured' ? 'Set SENT_DM_API_KEY, or run npm run demo, to read an account.' : 'No Sent client.');
  return value;
}

// The answer of a sandbox write. It is what Sent made up for the request, so nothing was filed and the stored market is not read again: the row is built from the answer.
async function sandboxAnswer(api: RegistrationApi, profileId: string | undefined, market: SmsMarket) {
  const owner = profileId ? await api.getSenderProfile(profileId) : null;
  const campaign = market.compliance?.campaign ?? market.compliance?.campaigns?.[0] ?? null;
  return {
    row: marketRow(owner ?? (profileId ? { id: profileId } : null), market),
    sent: {
      status: market.status ?? null,
      reasonCode: market.reason_code ?? null,
      reason: market.reason ?? null,
      brandName: market.compliance?.brand?.business_name?.trim() ?? null,
      useCases: (campaign?.use_cases ?? []).map((entry) => entry.use_case),
      volume: campaign?.volume ?? null,
    },
  };
}

async function mockPost(rt: Runtime, path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!rt.mockControl) throw new HttpError(404, 'The mock of Sent is not running.');
  const answer = await fetch(`${rt.mockControl}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
  return (await answer.json()) as Record<string, unknown>;
}

export interface EventState {
  accountId: string | null;
  country: string | null;
  numberType: string | null;
  state: MarketState;
}

export function statesOf(events: readonly ChannelEvent[]): EventState[] {
  const states = new Map<string, EventState>();
  for (const event of [...events].sort((a, b) => Date.parse(a.updatedAt ?? a.timestamp) - Date.parse(b.updatedAt ?? b.timestamp))) {
    const key = `${event.accountId}:${event.country}:${event.numberType}`;
    const current = states.get(key) ?? { accountId: event.accountId, country: event.country, numberType: event.numberType, state: initialState(null) };
    states.set(key, { ...current, state: applyChannelEvent(current.state, event) });
  }
  return [...states.values()];
}

const routes: Route[] = [
  {
    method: 'GET',
    pattern: /^\/api\/session$/,
    access: 'public',
    limit: 'read',
    handler: async ({ rt, req }) => json(sessionInfo(rt, req)),
  },
  {
    method: 'POST',
    pattern: /^\/api\/session$/,
    access: 'public',
    limit: 'signIn',
    handler: async ({ rt, req }) => {
      if (!rt.sessions) return json({ error: 'No password is set.' }, 400);
      const body = await readJson(req);
      const given = typeof body.password === 'string' ? body.password : '';
      if (!samePassword(given, rt.config.consolePassword)) return json({ error: 'The password is not right.' }, 401);
      return json({ ok: true }, 200, { 'set-cookie': rt.sessions.issue(req, Date.now()) });
    },
  },
  {
    method: 'DELETE',
    pattern: /^\/api\/session$/,
    access: 'public',
    limit: 'read',
    handler: async ({ rt, req }) => json({ ok: true }, 200, rt.sessions ? { 'set-cookie': rt.sessions.clear(req) } : {}),
  },
  {
    method: 'GET',
    pattern: /^\/api\/catalog$/,
    access: 'protected',
    limit: 'read',
    handler: async ({ rt, url }) => {
      const country = (url.searchParams.get('country') ?? 'US').toUpperCase();
      if (!/^[A-Z]{2}$/.test(country)) return badRequest('country must be a two letter country code.');
      let catalog = bundled(country);
      let source: 'account' | 'bundled' = 'bundled';
      let warning: string | null = null;
      if (rt.api) {
        try {
          catalog = await remember(`catalog:${country}`, 60_000, () => (rt.api as NonNullable<typeof rt.api>).getComplianceCatalog(country));
          source = 'account';
        } catch (error) {
          warning = error instanceof SentApiError ? `Sent answered ${error.status ?? 'with an error'}, so the bundled catalog is shown.` : 'Sent could not be reached, so the bundled catalog is shown.';
        }
      }
      const spec = tenDlcSpec(catalog);
      return json({
        country,
        source,
        warning,
        types: catalog.numberTypes.map((entry) => ({ type: entry.type, checklist: buildChecklist(country, entry), live: catalogFacts(entry) })),
        spec: spec ? { brand: spec.brand, campaign: spec.campaign } : null,
        useCases: Object.entries(USE_CASE_HELP).map(([value, help]) => ({ value, help })),
        time: TIME_FACTS,
        cost: COST_FACTS,
      });
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/board$/,
    access: 'protected',
    limit: 'read',
    handler: async ({ rt }) => {
      if (!rt.api) return json({ configured: false });
      const api = rt.api;
      const board: Board = await remember('board', 5000, () => buildBoard(api, { maxProfiles: rt.config.maxProfiles }));
      return json({ configured: true, ...board });
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/profiles$/,
    access: 'protected',
    limit: 'read',
    handler: async ({ rt }) => {
      const api = need(rt.api, rt);
      const profiles: SenderProfile[] = [];
      for (let page = 1; profiles.length < rt.config.maxProfiles; page++) {
        const answer = await remember(`profiles:${page}`, 10_000, () => api.listSenderProfiles(page, 100));
        profiles.push(...answer.profiles);
        if (!answer.pagination.has_more || answer.profiles.length === 0) break;
      }
      return json({ profiles: profiles.slice(0, rt.config.maxProfiles).map((profile) => ({ id: profile.id, name: profile.name ?? profile.id, shortName: profile.short_name ?? null, hasMarket: (profile.channels?.sms ?? []).some((market) => market.number_type === 'TEN_DLC') })) });
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/market$/,
    access: 'protected',
    limit: 'read',
    handler: async ({ rt, url }) => {
      const api = need(rt.api, rt);
      const profileId = profileOf(url.searchParams.get('profile')) ?? null;
      try {
        const { row, market } = await readMarketRow(api, profileId);
        const brand = market?.compliance?.brand;
        return json({ row, campaigns: market?.compliance?.campaigns ?? [], brand: brand ? { business_name: brand.business_name ?? null, inherit: brand.inherit ?? null, vetting: brand.vetting ?? null } : null });
      } catch (error) {
        if (error instanceof SentApiError) return sentError(error);
        throw error;
      }
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/validate$/,
    access: 'protected',
    limit: 'read',
    handler: async ({ rt, req }) => {
      const body = await readJson(req);
      const brand = brandOf(body.brand);
      const campaign = campaignOf(body.campaign);
      const profileId = profileOf(body.profileId);
      const spec: TenDlcSpec = DEFAULT_SPEC;
      const brandResult = validateBrand(brand, spec);
      const campaignResult = validateCampaign(campaign, spec, { brandName: brand.business_name?.trim() ?? '' });
      const request = previewRequest({ method: 'POST', path: '/v3/channels/sms', body: buildOpenMarketBody({ brand, campaign }) as unknown as Record<string, unknown>, profileId, idempotencyKey: `register-${randomUUID()}` });
      return json({ ok: brandResult.ok && campaignResult.ok, brand: brandResult, campaign: campaignResult, tier: campaignTier(campaign), request, curl: curlOf(request, rt.config.baseUrl ?? undefined) });
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/register$/,
    access: 'protected',
    limit: 'write',
    write: true,
    handler: async ({ rt, req }) => {
      const api = need(rt.api, rt);
      const body = await readJson(req);
      const profileId = profileOf(body.profileId);
      const brand = brandOf(body.brand);
      const campaign = campaignOf(body.campaign);
      const scenario = text(body.scenario, 'scenario');
      const idempotencyKey = idempotencyKeyOf(body.idempotencyKey, () => `register-${randomUUID()}`);
      if (scenario && rt.mockControl) await mockPost(rt, '/scenario', { profileId: profileId ?? null, scenario });
      try {
        const done =
          body.campaignOnly === true
            ? await addCampaignToMarket(api, { campaign, profileId, idempotencyKey, brandName: (await api.getMarket('US', 'TEN_DLC', profileId))?.compliance?.brand?.business_name ?? undefined })
            : await registerTenDlc(api, { brand, campaign, profileId, idempotencyKey });
        cached.clear();
        if (rt.sandboxOnly) return json({ ok: true, sandbox: true, ...(await sandboxAnswer(api, profileId, done.market)), warnings: done.issues.filter((issue) => issue.severity === 'warning') }, 202);
        const { row } = await readMarketRow(api, profileId ?? null);
        return json({ ok: true, row, warnings: done.issues.filter((issue) => issue.severity === 'warning') }, 202);
      } catch (error) {
        if (error instanceof ValidationFailed) return json({ error: 'validation', issues: error.issues }, 422);
        if (error instanceof SentApiError) return sentError(error);
        if (error instanceof WritesDisabledError) return json({ error: 'writes_disabled', message: error.message }, 403);
        throw error;
      }
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/campaigns\/plan$/,
    access: 'protected',
    limit: 'read',
    handler: async ({ rt, req }) => {
      const api = need(rt.api, rt);
      const body = await readJson(req);
      const profileId = profileOf(body.profileId);
      const campaignId = text(body.campaignId, 'campaignId') ?? '';
      if (!UUID.test(campaignId)) return badRequest('campaignId must be a campaign id.');
      const edited = campaignOf(body.edited);
      const market = await api.getMarket('US', 'TEN_DLC', profileId);
      const existing = market?.compliance?.campaigns?.find((entry: Campaign) => entry.id === campaignId);
      if (!existing) return json({ error: 'not_found', message: 'That campaign is not one of the market\u2019s campaigns.' }, 404);
      const plan = planCampaignFix(existing, edited, { brandName: market?.compliance?.brand?.business_name ?? undefined });
      const request = previewRequest({ method: 'PATCH', path: `/v3/channels/sms/US/TEN_DLC/campaigns/${campaignId}`, body: plan.changes, profileId, idempotencyKey: `fix-${randomUUID()}` });
      return json({ changes: plan.changes, issues: plan.issues, request, curl: curlOf(request, rt.config.baseUrl ?? undefined) });
    },
  },
  {
    method: 'PATCH',
    pattern: /^\/api\/campaigns\/([0-9a-f-]{36})$/i,
    access: 'protected',
    limit: 'write',
    write: true,
    handler: async ({ rt, req, params }) => {
      const api = need(rt.api, rt);
      const body = await readJson(req);
      const profileId = profileOf(body.profileId);
      const campaignId = params[0] as string;
      const edited = campaignOf(body.edited);
      const idempotencyKey = idempotencyKeyOf(body.idempotencyKey, () => `fix-${randomUUID()}`);
      try {
        const market = await api.getMarket('US', 'TEN_DLC', profileId);
        const existing = market?.compliance?.campaigns?.find((entry: Campaign) => entry.id === campaignId);
        if (!existing) return json({ error: 'not_found', message: 'That campaign is not one of the market\u2019s campaigns.' }, 404);
        const done = await fixCampaign(api, existing, { campaignId, profileId, edited, idempotencyKey, brandName: market?.compliance?.brand?.business_name ?? undefined });
        cached.clear();
        if (rt.sandboxOnly) return json({ ok: true, sandbox: true, ...(await sandboxAnswer(api, profileId, done.market)), changes: done.changes, warnings: done.issues.filter((issue) => issue.severity === 'warning') });
        const { row } = await readMarketRow(api, profileId ?? null);
        return json({ ok: true, row, changes: done.changes, warnings: done.issues.filter((issue) => issue.severity === 'warning') });
      } catch (error) {
        if (error instanceof ValidationFailed) return json({ error: 'validation', issues: error.issues }, 422);
        if (error instanceof SentApiError) return sentError(error);
        if (error instanceof WritesDisabledError) return json({ error: 'writes_disabled', message: error.message }, 403);
        throw error;
      }
    },
  },
  {
    method: 'GET',
    pattern: /^\/api\/events$/,
    access: 'protected',
    limit: 'read',
    handler: async ({ rt }) => {
      const stored = await rt.store.list(100);
      return json({ events: stored, states: statesOf(stored.map((entry) => entry.event)) });
    },
  },
  {
    method: 'POST',
    pattern: /^\/api\/mock\/(advance|scenario|reset)$/,
    access: 'protected',
    limit: 'write',
    write: true,
    handler: async ({ rt, req, params }) => {
      const body = params[0] === 'reset' ? {} : await readJson(req);
      const profileId = profileOf(body.profileId) ?? null;
      const answer = await mockPost(rt, `/${params[0]}`, { profileId, scenario: text(body.scenario, 'scenario') });
      // Starting the mock over also forgets the events it sent: they describe registrations that are gone, and the activity page would contradict the board.
      if (params[0] === 'reset') await rt.store.clear();
      cached.clear();
      return json(answer);
    },
  },
];

export const ROUTES: readonly Pick<Route, 'method' | 'pattern' | 'access' | 'limit' | 'write'>[] = routes;

export function createApiHandler(rt: Runtime): (req: Request) => Promise<Response> {
  return async (req) => {
    const url = new URL(req.url);
    const route = routes.find((entry) => entry.method === req.method && entry.pattern.test(url.pathname));
    if (!route) {
      const known = routes.some((entry) => entry.pattern.test(url.pathname));
      return json({ error: known ? 'Method not allowed.' : 'Not found.' }, known ? 405 : 404);
    }
    try {
      if (!sameOrigin(req)) return json({ error: 'The request came from another site.' }, 403);
      const key = `${route.limit}:${clientAddress(req, rt.config.trustProxy)}`;
      const limiter = rt.limiters[route.limit];
      if (!limiter.hit(key)) {
        // The window of the sign in limit is ten minutes, so the wait is read from the limiter and not guessed.
        const seconds = limiter.retryAfter(key);
        const wait = seconds < 60 ? `${seconds} ${seconds === 1 ? 'second' : 'seconds'}` : `${Math.ceil(seconds / 60)} ${Math.ceil(seconds / 60) === 1 ? 'minute' : 'minutes'}`;
        return json({ error: `Too many requests. Try again in ${wait}.` }, 429, { 'retry-after': String(seconds) });
      }
      if (route.access === 'protected') {
        if (isLocked(rt)) return json({ error: 'locked', message: 'A live key is set and CONSOLE_PASSWORD is not. Set CONSOLE_PASSWORD and SESSION_SECRET so the console does not show your account to everyone.' }, 503);
        if (rt.sessions && !rt.sessions.valid(req.headers.get('cookie'), Date.now())) return json({ error: 'sign_in', message: 'Sign in first.' }, 401);
      }
      if (route.write && !rt.writesAllowed) {
        return json({ error: 'writes_disabled', message: 'This console only reads from a real account. Registrations are filed with The Campaign Registry and cannot be taken back, so the console changes nothing. Copy the request shown on the page, or run the demo to try the whole flow.' }, 403);
      }
      const match = route.pattern.exec(url.pathname);
      return await route.handler({ rt, req, url, params: match?.slice(1) ?? [] });
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status);
      if (error instanceof SentApiError) return sentError(error);
      console.error(error instanceof Error ? error.message : error);
      return json({ error: 'The server could not handle the request.' }, 500);
    }
  };
}
