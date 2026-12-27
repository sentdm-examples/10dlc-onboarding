import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { pathToFileURL } from 'node:url';
import { GB_CATALOG_DATA, US_CATALOG_DATA } from '../src/catalog-fixtures';
import { signPayload } from '../src/signature';
import type { Brand, Campaign, MarketNumber, SenderProfile, SmsMarket, UseCaseEntry } from '../src/types';
import { DEFAULT_SPEC, type Issue, validateBrand, validateCampaign } from '../src/validate';

// An offline stand in for the parts of Sent's v3 API that a 10DLC registration uses, with scripted lifecycles. Nothing here talks to a real service and nothing is
// filed with a registry. The response shapes are the ones of the Sent docs and of read only calls to a real account (see docs/limitations.md for what the mock does not model).
//
// Reads
//   GET   /v3/me
//   GET   /v3/channels                           the organization's markets (x-profile-id reads a profile's)
//   GET   /v3/channels/sms                       the same markets, as a list
//   GET   /v3/channels/sms/{country}/compliance  the compliance catalog (US and GB are bundled)
//   GET   /v3/channels/sms/{country}/{type}      one market
//   GET   /v3/channels/sms/US/TEN_DLC/campaigns  the campaigns of the US TEN_DLC market
//   GET   /v3/sender-profiles, GET /v3/sender-profiles/{id}
// Writes (all honour "sandbox": true, which validates and applies nothing, and an Idempotency-Key)
//   POST  /v3/channels/sms                        open the US TEN_DLC market with a brand and a campaign
//   POST  /v3/channels/sms/US/TEN_DLC/campaigns   add a campaign
//   PATCH /v3/channels/sms/US/TEN_DLC/campaigns/{id}   correct a campaign
//   PATCH /v3/channels/sms/US/TEN_DLC             correct the brand
//   POST  /v3/sender-profiles                     create a profile
// Control routes, for the demo and the tests (not part of Sent's API)
//   GET   /__mock/state                           profiles, scenarios and the log of requests
//   POST  /__mock/advance   { profileId? }        move one registration one step along its script
//   POST  /__mock/scenario  { profileId?, scenario }   choose the script for the next registration: approved, action-needed or declined
//   POST  /__mock/webhook   { url, secret }       where to post the signed channel events
//   POST  /__mock/reset                           back to the seeded state
//
// Scripts. Each registration follows one script, one step each time it is advanced:
//   approved       filed and in review, then approved and a number is acquired, then live
//   action-needed  filed and in review, then sent back for correction (CHANNEL_002). After a correction, back in review, then approved if the consent narrative changed,
//                  otherwise sent back again, then live
//   declined       filed and in review, then declined by the carriers (CHANNEL_003)
// The reviewer's words in `reason` are scripted. Sent's own sentences differ.

export const MOCK_API_KEY = 'mock_key_for_offline_demo_only';

export type Scenario = 'approved' | 'action-needed' | 'declined';
export const SCENARIOS: readonly Scenario[] = ['approved', 'action-needed', 'declined'];

const ORG_ACCOUNT = '5c8e1a70-0d3b-4f6a-9a21-7d2f4b6c8e10';
const ORG_NAME = 'Northwind Messaging';

interface MockCampaign extends Campaign {
  id: string;
  status: string;
  // True once Sent has filed the campaign with The Campaign Registry. A filed campaign changes only when Sent asks for a correction.
  filed: boolean;
}

interface Registration {
  brand: Brand;
  brandInherit: boolean;
  campaigns: MockCampaign[];
  campaignInherit: boolean;
  numbers: MarketNumber[];
  status: string;
  reasonCode: string | null;
  reason: string | null;
  step: number;
  // The consent narrative when the reviewer asked for a correction, so a correction that leaves it as it was is sent back again.
  askedFlow: string | null;
}

interface Owner {
  id: string | null;
  accountId: string;
  name: string;
  shortName: string;
  description: string | null;
  createdAt: string;
  scenario: Scenario;
  reg: Registration | null;
  // Other markets (a bundled GB sender id), shown as read.
  other: SmsMarket[];
}

interface LoggedRequest {
  method: string;
  path: string;
  profileId: string | null;
  sandbox: boolean;
  idempotencyKey: string | null;
  body: unknown;
  status: number;
}

export interface MockOptions {
  port?: number;
  host?: string;
  apiKey?: string;
  webhook?: { url: string; secret: string };
  // Advance every registration that is not waiting on a correction, this often. Off by default: a person advances it with the control route.
  tickMs?: number;
  now?: () => Date;
}

export interface RunningMock {
  url: string;
  port: number;
  server: Server;
  close(): Promise<void>;
  setWebhook(target: { url: string; secret: string } | null): void;
  advance(profileId: string | null): Promise<{ changed: boolean; note: string }>;
  state(): unknown;
  requests: LoggedRequest[];
}

const uuid = (seed: string): string => `${seed.padEnd(8, '0').slice(0, 8)}-0000-4000-8000-000000000000`.replace(/[^0-9a-f-]/g, '0');

const BRAND_FIELDS = (name: string, legal: string, slug: string, ein: string): Brand => ({
  legal_name: legal,
  business_name: name,
  tax_id: ein,
  tax_id_type: 'us_ein',
  ein_issuing_country: 'US',
  entity_type: 'PRIVATE_PROFIT',
  street: '100 Example Street',
  city: 'Portland',
  state: 'OR',
  postal_code: '97201',
  country: 'US',
  website: `https://${slug}.example.com`,
  contact_name: 'Registration Contact',
  contact_email: `hello@${slug}.example.com`,
  contact_phone: '+12125550100',
});

function campaignFor(name: string, slug: string, uses: UseCaseEntry[], volume: string, flow?: string): Omit<MockCampaign, 'id' | 'status' | 'filed'> {
  return {
    inherit: false,
    description: `${name} sends updates to customers who asked for them when they booked or bought.`,
    message_flow: flow ?? `Customers opt in on ${slug}.example.com by ticking an optional box that is unchecked by default. Consent is not a condition of purchase.`,
    use_cases: uses,
    opt_in_message: `${name}: you are subscribed to updates. Msg frequency may vary. Msg & data rates may apply. Reply HELP for help, STOP to opt out.`,
    opt_out_message: `${name}: you have been unsubscribed and will not receive more messages.`,
    help_message: `${name}: for help, email support@${slug}.example.com. Reply STOP to opt out.`,
    opt_in_keywords: 'START,YES',
    opt_out_keywords: 'STOP,CANCEL',
    help_keywords: 'HELP',
    privacy_policy_link: `https://${slug}.example.com/privacy`,
    terms_and_conditions_link: `https://${slug}.example.com/terms`,
    volume,
  };
}

const SCRIPTED_ASK = 'The reviewer asked for the consent narrative to name the page where people opt in, say that the box starts unchecked, and say that consent is not a condition of purchase.';

export async function startMock(options: MockOptions = {}): Promise<RunningMock> {
  const apiKey = options.apiKey ?? MOCK_API_KEY;
  const now = options.now ?? (() => new Date());
  let webhook = options.webhook ?? null;
  const requests: LoggedRequest[] = [];
  let owners: Owner[] = [];
  const idempotent = new Map<string, { hash: string; status: number; body: unknown }>();
  const deliveries: Promise<unknown>[] = [];

  const iso = (): string => now().toISOString();
  const org = (): Owner => owners[0] as Owner;
  const ownerOf = (profileId: string | null): Owner | null => (profileId === null ? org() : (owners.find((owner) => owner.id === profileId) ?? null));

  function newOwner(input: { id: string | null; name: string; shortName: string; scenario?: Scenario; description?: string | null }): Owner {
    return { id: input.id, accountId: input.id ?? ORG_ACCOUNT, name: input.name, shortName: input.shortName, description: input.description ?? null, createdAt: iso(), scenario: input.scenario ?? 'approved', reg: null, other: [] };
  }

  const vet = (status: string, score: number | null): Brand['vetting'] => ({ score, status, vetted_at: score === null ? null : iso(), expires_at: score === null ? null : new Date(now().getTime() + 365 * 86_400_000).toISOString() });

  function open(owner: Owner, input: { brand: Brand; brandInherit: boolean; campaign: Campaign | null; campaignInherit: boolean }): Registration {
    const reg: Registration = {
      brand: input.brandInherit ? { inherit: true } : { ...input.brand, inherit: false, id: randomUUID(), vetting: null },
      brandInherit: input.brandInherit,
      campaigns: [],
      campaignInherit: input.campaignInherit,
      numbers: [],
      status: 'PROVISIONING',
      reasonCode: 'CHANNEL_011',
      reason: 'Sent is setting this market up. Nothing is needed from you.',
      step: 0,
      askedFlow: null,
    };
    if (input.campaign) reg.campaigns.push({ ...input.campaign, id: randomUUID(), inherit: false, status: 'PENDING_REVIEW', filed: false });
    owner.reg = reg;
    if (input.campaignInherit && org().reg) {
      reg.status = 'ACTIVE';
      reg.reasonCode = null;
      reg.reason = null;
      reg.numbers = [{ sender_id: randomUUID(), sender_value: `+1212555${String(100 + owners.length).padStart(4, '0')}`, area_code: '212', status: 'ACTIVE', campaign_id: org().reg?.campaigns[0]?.id ?? null }];
      reg.step = 99;
    } else if (!input.campaign) {
      reg.status = 'ACTION_NEEDED';
      reg.reasonCode = 'CHANNEL_001';
      reg.reason = 'Waiting on you: add a campaign with POST /v3/channels/sms/US/TEN_DLC/campaigns.';
    } else {
      toReview(reg);
    }
    return reg;
  }

  function toReview(reg: Registration): void {
    reg.status = 'PENDING_REVIEW';
    reg.reasonCode = 'CHANNEL_009';
    const first = reg.campaigns.find((campaign) => campaign.status === 'PENDING_REVIEW');
    reg.reason = `Your campaign ${first?.id ?? ''} is awaiting submission or review by The Campaign Registry and the carriers. Nothing is needed from you.`.replace('campaign  is', 'campaign is');
  }

  function approve(reg: Registration, owner: Owner): void {
    for (const campaign of reg.campaigns) if (campaign.status === 'PENDING_REVIEW') Object.assign(campaign, { status: 'ACTIVE', filed: true });
    if (!reg.brandInherit) reg.brand.vetting = vet('ACTIVE', 78);
    reg.status = 'PROVISIONING';
    reg.reasonCode = 'CHANNEL_010';
    reg.reason = 'Your registration was approved and Sent is acquiring a number for it.';
    reg.numbers = [{ sender_id: randomUUID(), sender_value: null, area_code: '212', status: 'PROVISIONING', campaign_id: reg.campaigns.find((campaign) => campaign.status === 'ACTIVE')?.id ?? null }];
    void owner;
  }

  // Moves the registration of one owner one step along its script. Returns the event to publish, or null when it waits for a person.
  function step(owner: Owner): { event: string; note: string } | null {
    const reg = owner.reg;
    if (!reg) return null;
    const script = owner.scenario;
    if (reg.status === 'PENDING_REVIEW') {
      const pending = reg.campaigns.filter((campaign) => campaign.status === 'PENDING_REVIEW');
      for (const campaign of pending) campaign.filed = true;
      if (!reg.brandInherit && !reg.brand.vetting) reg.brand.vetting = vet('PENDING', null);
      if (script === 'declined') {
        for (const campaign of pending) campaign.status = 'DECLINED';
        reg.status = 'ACTION_NEEDED';
        reg.reasonCode = 'CHANNEL_003';
        reg.reason = `Your campaign ${pending[0]?.id ?? ''} was declined by the carriers. Sent emailed the details. Contact support to have it refiled.`;
        return { event: 'channel.rejected', note: 'The carriers declined the campaign.' };
      }
      if (script === 'action-needed' && reg.step < 2) {
        for (const campaign of pending) campaign.status = 'ACTION_NEEDED';
        reg.status = 'ACTION_NEEDED';
        reg.reasonCode = 'CHANNEL_002';
        reg.reason = `Your campaign ${pending[0]?.id ?? ''} came back from review and must be corrected. ${SCRIPTED_ASK}`;
        reg.askedFlow = pending[0]?.message_flow ?? '';
        reg.step = 2;
        return { event: 'channel.changes_requested', note: 'A reviewer sent the campaign back for correction.' };
      }
      if (script === 'action-needed' && pending.some((campaign) => campaign.message_flow === reg.askedFlow)) {
        for (const campaign of pending) campaign.status = 'ACTION_NEEDED';
        reg.status = 'ACTION_NEEDED';
        reg.reasonCode = 'CHANNEL_002';
        reg.reason = `Your campaign ${pending[0]?.id ?? ''} came back from review again: the consent narrative is the same as before. ${SCRIPTED_ASK}`;
        return { event: 'channel.changes_requested', note: 'The consent narrative did not change, so the reviewer sent the campaign back again.' };
      }
      approve(reg, owner);
      reg.step = 3;
      return { event: 'channel.approved', note: 'The carriers approved the campaign. Sent is acquiring a number.' };
    }
    if (reg.status === 'PROVISIONING' && reg.reasonCode === 'CHANNEL_010') {
      const number = reg.numbers[0];
      if (number) Object.assign(number, { sender_value: `+1212555${String(200 + owners.indexOf(owner)).padStart(4, '0')}`, status: 'ACTIVE' });
      reg.status = 'ACTIVE';
      reg.reasonCode = null;
      reg.reason = null;
      reg.step = 4;
      return { event: 'channel.activated', note: 'A number is assigned and the market can send.' };
    }
    return null;
  }

  function seed(): void {
    owners = [newOwner({ id: null, name: ORG_NAME, shortName: 'NORTHWIND' })];
    const base = org();
    base.reg = {
      brand: { ...BRAND_FIELDS('Northwind Messaging', 'Northwind Messaging Inc', 'northwind', '98-7654321'), inherit: false, id: uuid('b0000001'), vetting: vet('ACTIVE', 82) },
      brandInherit: false,
      campaigns: [{ ...campaignFor('Northwind Messaging', 'northwind', [{ use_case: 'CUSTOMER_CARE', sample_messages: ['Northwind Messaging: your ticket was updated. Reply STOP to opt out.'] }, { use_case: 'ACCOUNT_NOTIFICATION', sample_messages: ['Northwind Messaging: your plan renews on Friday. Reply STOP to opt out.'] }], '5000'), id: uuid('c0000001'), status: 'ACTIVE', filed: true }],
      campaignInherit: false,
      numbers: [{ sender_id: uuid('d0000001'), sender_value: '+12125550100', area_code: '212', status: 'ACTIVE', campaign_id: uuid('c0000001') }],
      status: 'ACTIVE',
      reasonCode: null,
      reason: null,
      step: 4,
      askedFlow: null,
    };
    base.other = [{ country: 'GB', number_type: 'ALPHANUMERIC', numbers: [{ sender_value: 'NORTHWIND', area_code: null, status: 'ACTIVE' }], status: 'ACTIVE', compliance: { documents: [] } }];

    const profile = (id: string, name: string, shortName: string, scenario: Scenario): Owner => {
      const owner = newOwner({ id: uuid(id), name, shortName, scenario });
      owners.push(owner);
      return owner;
    };
    const slugOf = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const register = (owner: Owner, uses: UseCaseEntry[], volume: string, until: number): void => {
      const slug = slugOf(owner.name);
      const reg = open(owner, { brand: BRAND_FIELDS(owner.name, `${owner.name} LLC`, slug, '12-3456789'), brandInherit: false, campaign: campaignFor(owner.name, slug, uses, volume) as Campaign, campaignInherit: false });
      for (let i = 0; i < until; i++) {
        const done = step(owner);
        if (!done) break;
      }
      void reg;
    };
    const samples = (brand: string, text: string): UseCaseEntry[] => [{ use_case: 'ACCOUNT_NOTIFICATION', sample_messages: [`${brand}: ${text} Reply STOP to opt out.`] }];

    register(profile('e0000001', 'Maple Street Dental', 'MAPLEDENT', 'approved'), samples('Maple Street Dental', 'your cleaning is tomorrow at 9:30 am.'), '800', 3);
    register(profile('e0000002', 'Juniper Home Services', 'JUNIPER', 'approved'), samples('Juniper Home Services', 'your visit is tomorrow between 9 and 11 am.'), '1500', 0);
    register(profile('e0000003', 'Harbor Bike Repair', 'HARBORBIKE', 'action-needed'), samples('Harbor Bike Repair', 'your bike is ready for pickup.'), '300', 1);
    register(profile('e0000004', 'Cedar Pet Care', 'CEDARPET', 'declined'), samples('Cedar Pet Care', 'your appointment is on Tuesday.'), '600', 1);
    register(profile('e0000007', 'Alder Yoga Studio', 'ALDERYOGA', 'approved'), samples('Alder Yoga Studio', 'class starts in one hour.'), '400', 3);
    const lapsed = ownerOf(uuid('e0000007'));
    if (lapsed?.reg) {
      lapsed.reg.status = 'INACTIVE';
      lapsed.reg.reasonCode = 'CHANNEL_008';
      lapsed.reg.reason = 'This market has no sender: its campaign lapsed. Contact support to restore it or request a new sender.';
      for (const campaign of lapsed.reg.campaigns) campaign.status = 'INACTIVE';
      for (const number of lapsed.reg.numbers) number.status = 'INACTIVE';
    }
    const lantern = profile('e0000005', 'Lantern Books', 'LANTERN', 'approved');
    open(lantern, { brand: {}, brandInherit: true, campaign: null, campaignInherit: true });
    profile('e0000006', 'Birch Law Office', 'BIRCHLAW', 'approved');
    const fern = profile('e0000008', 'Fern Garden Supply', 'FERNGARDEN', 'approved');
    fern.reg = {
      brand: { ...BRAND_FIELDS('Fern Garden Supply', 'Fern Garden Supply LLC', 'fern-garden', '45-6789012'), inherit: false },
      brandInherit: false,
      campaigns: [],
      campaignInherit: false,
      numbers: [],
      status: 'PROVISIONING',
      reasonCode: 'CHANNEL_011',
      reason: 'Sent is setting this market up. Nothing is needed from you.',
      step: 0,
      askedFlow: null,
    };
  }
  seed();

  // ---- reading ----------------------------------------------------------------------------------------------------------

  const campaignView = (campaign: MockCampaign, inherit: boolean): Campaign => {
    const { filed: _filed, ...rest } = campaign;
    return { ...rest, inherit };
  };

  function marketOf(owner: Owner): SmsMarket | null {
    const reg = owner.reg;
    if (!reg) return null;
    const base = org().reg;
    const brand: Brand = reg.brandInherit ? { ...(base?.brand ?? {}), inherit: true } : reg.brand;
    const own = reg.campaigns.map((campaign) => campaignView(campaign, false));
    const inherited = reg.campaignInherit ? (base?.campaigns ?? []).map((campaign) => campaignView(campaign, true)) : [];
    const campaigns = [...inherited, ...own];
    const view: SmsMarket = {
      country: 'US',
      number_type: 'TEN_DLC',
      numbers: reg.numbers,
      status: reg.status,
      ...(reg.status === 'ACTIVE' ? {} : { reason_code: reg.reasonCode, reason: reg.reason }),
      compliance: { brand, ...(campaigns[0] ? { campaign: { ...campaigns[0], id: undefined } } : {}), campaigns, documents: [] },
    };
    return view;
  }

  // A list read does not check a market's requirements, so its reason says so. The single read does.
  const listed = (owner: Owner): SmsMarket => {
    const market = marketOf(owner) as SmsMarket;
    if (market.status === 'ACTIVE' || owner.id === null) return market;
    const { compliance: _compliance, ...rest } = market;
    return { ...rest, reason: `${market.reason ?? ''} Compliance requirements have not been checked. Read GET /v3/channels/sms/US/TEN_DLC to check what is outstanding.`.trim() };
  };

  const allMarkets = (owner: Owner): SmsMarket[] => [...(marketOf(owner) ? [owner.id === null ? (marketOf(owner) as SmsMarket) : listed(owner)] : []), ...owner.other];

  function profileView(owner: Owner): SenderProfile {
    const reg = owner.reg;
    const market = marketOf(owner);
    return {
      id: owner.id as string,
      name: owner.name,
      short_name: owner.shortName,
      description: owner.description,
      organization_id: 1,
      notifications: 'ORGANIZATION',
      billing: { inherit: true },
      created_at: owner.createdAt,
      channels: { sms: reg ? [listed(owner)] : [], whatsapp: null, rcs: null, mms: [], voice: [] },
      compliance: reg ? { brand: market?.compliance?.brand ?? null, campaigns: market?.compliance?.campaigns ?? [] } : {},
    };
  }

  // ---- events -----------------------------------------------------------------------------------------------------------

  async function publish(owner: Owner, event: string): Promise<void> {
    if (!webhook) return;
    const market = marketOf(owner);
    if (!market) return;
    const body = JSON.stringify({
      field: 'channel',
      event,
      timestamp: iso(),
      request_id: `req_${randomUUID().slice(0, 12)}`,
      payload: {
        channel: 'sms',
        status: market.status,
        account_id: owner.accountId,
        country: 'US',
        number_type: 'TEN_DLC',
        ...(market.numbers?.[0]?.sender_value ? { sender_value: market.numbers[0].sender_value } : {}),
        compliance: market.compliance,
        ...(market.reason_code ? { reason_code: market.reason_code } : {}),
        ...(market.reason ? { reason: market.reason } : {}),
        updated_at: iso(),
      },
    });
    const id = `msg_${randomUUID()}`;
    const timestamp = String(Math.floor(now().getTime() / 1000));
    const target = webhook;
    const delivery = fetch(target.url, { method: 'POST', headers: { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signPayload(body, id, timestamp, target.secret) }, body }).catch(() => undefined);
    deliveries.push(delivery);
  }

  async function advance(profileId: string | null): Promise<{ changed: boolean; note: string }> {
    const owner = ownerOf(profileId);
    if (!owner?.reg) return { changed: false, note: 'This owner holds no US TEN_DLC market.' };
    if (owner.reg.status === 'ACTION_NEEDED' && owner.reg.reasonCode !== 'CHANNEL_011') {
      return { changed: false, note: owner.reg.reasonCode === 'CHANNEL_003' ? 'The campaign was declined. The script ends here.' : 'The market waits for a correction from you.' };
    }
    const done = step(owner);
    if (!done) return { changed: false, note: owner.reg.status === 'ACTIVE' ? 'The market is live. The script ends here.' : 'Nothing to advance.' };
    await publish(owner, done.event);
    return { changed: true, note: done.note };
  }

  // ---- http -------------------------------------------------------------------------------------------------------------

  const requestId = (): string => `req_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const meta = (id: string) => ({ request_id: id, timestamp: iso(), version: 'v3' });

  function send(res: ServerResponse, status: number, payload: unknown, extra: Record<string, string> = {}): void {
    res.writeHead(status, { 'content-type': 'application/json', 'x-api-version': 'v3', ...extra });
    res.end(JSON.stringify(payload));
  }
  const ok = (res: ServerResponse, status: number, data: unknown, id: string, extra: Record<string, string> = {}): number => {
    send(res, status, { success: true, data, error: null, meta: meta(id) }, { 'x-request-id': id, ...extra });
    return status;
  };
  const fail = (res: ServerResponse, status: number, code: string, message: string, id: string, details: Record<string, string[]> | null = null): number => {
    send(res, status, { success: false, data: null, error: { code, message, details, doc_url: 'https://docs.sent.dm/reference/api/error-catalog' }, meta: meta(id), status }, { 'x-request-id': id });
    return status;
  };

  const readBody = async (req: IncomingMessage): Promise<Record<string, unknown> | null> => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const text = Buffer.concat(chunks).toString('utf8');
    if (text.trim() === '') return {};
    try {
      const parsed: unknown = JSON.parse(text);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };

  // Validation errors keyed the way the docs say: a campaign endpoint names the field, the market endpoint names `compliance.campaign.field`.
  const details = (issues: Issue[], prefix: string): Record<string, string[]> => {
    const out: Record<string, string[]> = {};
    for (const entry of issues.filter((issue) => issue.severity === 'error')) {
      const key = entry.path.replace(/^(brand|campaign)\./, prefix === '' ? '' : `${prefix}$1.`).replace(/\[\d+\]/g, '');
      out[key] = [...(out[key] ?? []), entry.message];
    }
    return out;
  };

  const cache = (key: string | null, hash: string, produce: () => { status: number; body: unknown }, res: ServerResponse, id: string): { replayed: boolean } => {
    if (key) {
      const stored = idempotent.get(key);
      if (stored) {
        if (stored.hash !== hash) {
          fail(res, 422, 'CONFLICT_005', 'This Idempotency-Key was already used for a different request. Send a new key for a new operation, or repeat the original request unchanged to receive its response.', id);
          return { replayed: true };
        }
        send(res, stored.status, stored.body, { 'x-request-id': id, 'idempotent-replayed': 'true' });
        return { replayed: true };
      }
    }
    const made = produce();
    if (key && made.status < 300) idempotent.set(key, { hash, ...made });
    send(res, made.status, made.body, { 'x-request-id': id });
    return { replayed: false };
  };

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const id = requestId();
    const url = new URL(req.url ?? '/', 'http://mock');
    const method = req.method ?? 'GET';
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const profileHeader = typeof req.headers['x-profile-id'] === 'string' ? req.headers['x-profile-id'] : null;
    const key = typeof req.headers['idempotency-key'] === 'string' ? req.headers['idempotency-key'] : null;
    const logged: LoggedRequest = { method, path, profileId: profileHeader, sandbox: false, idempotencyKey: key, body: null, status: 0 };
    const finish = (status: number): void => {
      logged.status = status;
      if (!path.startsWith('/__mock')) requests.push(logged);
    };

    // Control routes first: they are not Sent's API and need no key.
    if (path.startsWith('/__mock')) {
      const body = method === 'POST' ? ((await readBody(req)) ?? {}) : {};
      const profileId = typeof body.profileId === 'string' ? body.profileId : null;
      if (method === 'GET' && path === '/__mock/state') return void send(res, 200, mockState());
      if (method === 'GET' && path === '/__mock/requests') return void send(res, 200, requests);
      if (method === 'POST' && path === '/__mock/reset') {
        seed();
        idempotent.clear();
        requests.length = 0;
        return void send(res, 200, { ok: true });
      }
      if (method === 'POST' && path === '/__mock/advance') return void send(res, 200, await advance(profileId));
      if (method === 'POST' && path === '/__mock/scenario') {
        const owner = ownerOf(profileId);
        if (!owner || !SCENARIOS.includes(body.scenario as Scenario)) return void send(res, 400, { error: 'Unknown profile or scenario.' });
        owner.scenario = body.scenario as Scenario;
        return void send(res, 200, { ok: true, scenario: owner.scenario });
      }
      if (method === 'POST' && path === '/__mock/webhook') {
        webhook = typeof body.url === 'string' && typeof body.secret === 'string' ? { url: body.url, secret: body.secret } : null;
        return void send(res, 200, { ok: true });
      }
      return void send(res, 404, { error: 'No such control route.' });
    }

    const given = typeof req.headers['x-api-key'] === 'string' ? req.headers['x-api-key'] : (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
    if (given !== apiKey) return finish(fail(res, 401, 'AUTH_002', 'Invalid or missing API key', id));

    const owner = profileHeader === null || profileHeader === '' ? org() : ownerOf(profileHeader);
    if (!owner) return finish(fail(res, 404, 'RESOURCE_004', 'The profile could not be read.', id));
    const body = method === 'POST' || method === 'PATCH' ? await readBody(req) : {};
    if (body === null) return finish(fail(res, 400, 'VALIDATION_001', 'Request validation failed', id, { body: ['The request body is not valid JSON.'] }));
    logged.body = body;
    const sandbox = body.sandbox === true;
    logged.sandbox = sandbox;
    const hash = JSON.stringify([method, path, profileHeader, body]);
    const parts = path.split('/').filter((part) => part !== '');

    if (method === 'GET' && path === '/v3/me') return finish(ok(res, 200, { id: owner.accountId, name: owner.name }, id));
    if (method === 'GET' && path === '/v3/channels') return finish(ok(res, 200, { customer_id: owner.accountId, sms: allMarkets(owner), whatsapp: null, rcs: null, mms: [], voice: [] }, id));
    if (method === 'GET' && path === '/v3/channels/sms') return finish(ok(res, 200, allMarkets(owner), id));

    if (method === 'GET' && parts.length === 5 && parts[0] === 'v3' && parts[1] === 'channels' && parts[2] === 'sms' && parts[4] === 'compliance') {
      const country = (parts[3] ?? '').toUpperCase();
      const data = country === 'US' ? US_CATALOG_DATA : country === 'GB' ? GB_CATALOG_DATA : { channel: 'sms', country, number_types: [] };
      return finish(ok(res, 200, data, id));
    }

    if (method === 'GET' && path === '/v3/channels/sms/US/TEN_DLC/campaigns') {
      const market = marketOf(owner);
      return finish(market ? ok(res, 200, market.compliance?.campaigns ?? [], id) : fail(res, 404, 'RESOURCE_004', 'This account holds no US TEN_DLC market.', id));
    }

    if (method === 'GET' && parts.length === 5 && parts[1] === 'channels' && parts[2] === 'sms') {
      const country = (parts[3] ?? '').toUpperCase();
      const type = (parts[4] ?? '').toUpperCase().replace(/^10DLC$/, 'TEN_DLC');
      const market = country === 'US' && type === 'TEN_DLC' ? marketOf(owner) : owner.other.find((entry) => entry.country === country && entry.number_type === type);
      return finish(market ? ok(res, 200, market, id) : fail(res, 404, 'RESOURCE_004', 'This account holds no such market.', id));
    }

    if (method === 'GET' && path === '/v3/sender-profiles') {
      const page = Math.max(1, Number(url.searchParams.get('page') ?? 1) || 1);
      const size = Math.min(100, Math.max(1, Number(url.searchParams.get('page_size') ?? 20) || 20));
      const newest = owners.slice(1).reverse();
      const slice = newest.slice((page - 1) * size, page * size);
      return finish(ok(res, 200, { sender_profiles: slice.map(profileView), pagination: { page, page_size: size, total_count: newest.length, total_pages: Math.max(1, Math.ceil(newest.length / size)), has_more: page * size < newest.length, cursors: null } }, id));
    }
    if (method === 'GET' && parts.length === 3 && parts[1] === 'sender-profiles') {
      const found = owners.slice(1).find((entry) => entry.id === parts[2]);
      return finish(found ? ok(res, 200, profileView(found), id) : fail(res, 404, 'RESOURCE_004', 'The sender profile could not be read.', id));
    }

    if (method === 'POST' && path === '/v3/sender-profiles') {
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const shortName = typeof body.short_name === 'string' ? body.short_name.trim() : '';
      const problems: Record<string, string[]> = {};
      if (name === '' || name.length > 200) problems.name = ['name is required and may have up to 200 characters.'];
      if (!/^(?=.*[A-Za-z])[A-Za-z0-9 ]{3,11}$/.test(shortName)) problems.short_name = ['short_name is 3 to 11 characters of letters, numbers and spaces, with at least one letter.'];
      if (Object.keys(problems).length > 0) return finish(fail(res, 400, 'VALIDATION_001', 'Request validation failed', id, problems));
      if (sandbox) return finish(ok(res, 201, { id: randomUUID(), name, short_name: shortName }, id, { 'x-sandbox': 'true' }));
      cache(key, hash, () => {
        const created = newOwner({ id: randomUUID(), name, shortName });
        owners.push(created);
        return { status: 201, body: { success: true, data: profileView(created), error: null, meta: meta(id) } };
      }, res, id);
      return finish(res.statusCode);
    }

    // ---- writes to the market ----
    const write = method === 'POST' || method === 'PATCH';
    if (write && parts[0] === 'v3' && parts[1] === 'channels' && parts[2] === 'sms') {
      if (method === 'POST' && parts.length === 3) return finish(openMarket(owner, body, sandbox, key, hash, res, id));
      if (method === 'POST' && path === '/v3/channels/sms/US/TEN_DLC/campaigns') return finish(addCampaign(owner, body, sandbox, key, hash, res, id));
      if (method === 'PATCH' && parts.length === 7 && parts[5] === 'campaigns') return finish(patchCampaign(owner, parts[6] as string, body, sandbox, key, hash, res, id));
      if (method === 'PATCH' && path === '/v3/channels/sms/US/TEN_DLC') return finish(patchBrand(owner, body, sandbox, key, hash, res, id));
    }
    return finish(fail(res, 404, 'RESOURCE_004', `The mock does not implement ${method} ${path}.`, id));
  }

  function marketAnswer(owner: Owner, status: number, id: string): { status: number; body: unknown } {
    return { status, body: { success: true, data: marketOf(owner), error: null, meta: meta(id) } };
  }

  function openMarket(owner: Owner, body: Record<string, unknown>, sandbox: boolean, key: string | null, hash: string, res: ServerResponse, id: string): number {
    const country = String(body.country ?? '').toUpperCase();
    const type = String(body.number_type ?? '').toUpperCase().replace(/^10DLC$/, 'TEN_DLC');
    if (country !== 'US' || type !== 'TEN_DLC') return fail(res, 400, 'BUSINESS_015', 'Market not supported: the mock opens only the US TEN_DLC market.', id, { number_type: [`${country} ${type} is not available in the mock.`] });
    const compliance = (body.compliance ?? {}) as { brand?: Brand & { inherit?: boolean }; campaign?: (Campaign & { inherit?: boolean }) | null };
    const problems: Record<string, string[]> = {};
    if (!compliance.brand) return fail(res, 400, 'VALIDATION_001', 'Request validation failed', id, { 'compliance.brand': ['compliance.brand is required when channels.sms.number_type is TEN_DLC.'] });
    const inheritBrand = compliance.brand.inherit === true;
    const inheritCampaign = compliance.campaign?.inherit === true;
    if (inheritCampaign && !inheritBrand) problems['compliance.campaign'] = ['compliance.campaign can only be inherited together with the brand.'];
    if (owner.id === null && (inheritBrand || inheritCampaign)) problems[inheritBrand ? 'compliance.brand' : 'compliance.campaign'] = ['Only a Sender Profile can inherit.'];
    if (owner.id !== null && inheritBrand && !org().reg?.brand.id) problems['compliance.brand'] = ['Your organization has no brand to inherit.'];
    if (owner.id !== null && inheritCampaign && (org().reg?.campaigns.length ?? 0) === 0) problems['compliance.campaign'] = ['Your organization has no campaign to inherit.'];
    if (!inheritBrand) {
      const checked = validateBrand(compliance.brand as Record<string, string>, DEFAULT_SPEC);
      Object.assign(problems, details(checked.issues, 'compliance.'));
    }
    if (compliance.campaign && !inheritCampaign) {
      const checked = validateCampaign(compliance.campaign, DEFAULT_SPEC);
      Object.assign(problems, details(checked.issues, 'compliance.'));
    }
    if (Object.keys(problems).length > 0) return fail(res, 400, 'VALIDATION_001', 'Request validation failed', id, problems);
    if (owner.reg && !(key && idempotent.has(key))) return fail(res, 409, 'CONFLICT_025', 'This account already holds the US TEN_DLC market. Add a campaign with POST /v3/channels/sms/US/TEN_DLC/campaigns.', id);
    if (sandbox) {
      send(res, 202, { success: true, data: { country: 'US', number_type: 'TEN_DLC', numbers: [], status: 'PROVISIONING', reason_code: 'CHANNEL_011', reason: 'Simulated. Nothing was added.' }, error: null, meta: meta(id) }, { 'x-sandbox': 'true', 'x-request-id': id });
      return 202;
    }
    let published = false;
    cache(key, hash, () => {
      open(owner, { brand: compliance.brand as Brand, brandInherit: inheritBrand, campaign: inheritCampaign ? null : (compliance.campaign ?? null), campaignInherit: inheritCampaign });
      published = true;
      return marketAnswer(owner, 202, id);
    }, res, id);
    if (published) void publish(owner, (owner.reg as Registration | null)?.status === 'ACTIVE' ? 'channel.activated' : 'channel.submitted');
    return res.statusCode;
  }

  function addCampaign(owner: Owner, body: Record<string, unknown>, sandbox: boolean, key: string | null, hash: string, res: ServerResponse, id: string): number {
    const reg = owner.reg;
    if (!reg) return fail(res, 404, 'RESOURCE_004', 'This account holds no US TEN_DLC market. Add the market first with POST /v3/channels/sms.', id);
    if (!reg.brandInherit && !reg.brand.id) return fail(res, 400, 'VALIDATION_001', 'Request validation failed', id, { brand: ['The market\u2019s identity has no registration yet.'] });
    const { sandbox: _sandbox, id: _id, inherit: _inherit, ...fields } = body;
    const checked = validateCampaign(fields as Campaign, DEFAULT_SPEC);
    const problems = details(checked.issues, '');
    if (Object.keys(problems).length > 0) return fail(res, 400, 'VALIDATION_001', 'Request validation failed', id, problems);
    if (sandbox) {
      send(res, 202, marketAnswer(owner, 202, id).body, { 'x-sandbox': 'true', 'x-request-id': id });
      return 202;
    }
    cache(key, hash, () => {
      reg.campaigns.push({ ...(fields as Campaign), id: randomUUID(), inherit: false, status: 'PENDING_REVIEW', filed: false } as MockCampaign);
      toReview(reg);
      reg.step = 0;
      return marketAnswer(owner, 202, id);
    }, res, id);
    void publish(owner, 'channel.submitted');
    return res.statusCode;
  }

  function patchCampaign(owner: Owner, campaignId: string, body: Record<string, unknown>, sandbox: boolean, key: string | null, hash: string, res: ServerResponse, id: string): number {
    const reg = owner.reg;
    if (!reg) return fail(res, 404, 'RESOURCE_004', 'This account holds no US TEN_DLC market.', id);
    const inherited = reg.campaignInherit ? (org().reg?.campaigns ?? []) : [];
    const own = reg.campaigns.find((campaign) => campaign.id === campaignId);
    if (!own) return fail(res, inherited.some((campaign) => campaign.id === campaignId) ? 409 : 404, inherited.some((campaign) => campaign.id === campaignId) ? 'RESOURCE_007' : 'RESOURCE_010', inherited.some((campaign) => campaign.id === campaignId) ? 'This campaign is your organization\u2019s to change.' : 'Campaign not found for this profile', id);
    const { sandbox: _sandbox, id: _id, inherit, ...changes } = body;
    if (inherit === true) return fail(res, 400, 'VALIDATION_001', 'Request validation failed', id, { inherit: ['This call changes a campaign\u2019s fields, not whose campaign you run on.'] });
    if (own.status === 'INACTIVE') return fail(res, 409, 'CONFLICT_020', 'This campaign is out of service (expired, deactivated or released), so it cannot be changed or given numbers', id);
    if (own.filed && own.status !== 'ACTION_NEEDED') return fail(res, 409, 'RESOURCE_007', 'The campaign is filed with TCR and no correction was asked for.', id);
    const merged = { ...own, ...changes } as Campaign;
    const checked = validateCampaign(merged, DEFAULT_SPEC);
    const problems = details(checked.issues, '');
    // Only the fields of this request are keyed in the answer, as the docs say a rejected field is keyed by its name.
    const named = Object.fromEntries(Object.entries(problems).filter(([field]) => (field.split('.')[0] ?? '') in changes));
    if (Object.keys(named).length > 0) return fail(res, 400, 'VALIDATION_001', 'Request validation failed', id, named);
    if (typeof changes.volume === 'string' && own.filed) {
      const tier = (value: unknown): string => (Number(value) >= 2000 ? 'standard' : 'low');
      if (tier(changes.volume) !== tier(own.volume)) return fail(res, 409, 'CONFLICT_017', 'This campaign is registered with TCR, so its volume can no longer move between low and high volume', id);
    }
    if (sandbox) {
      send(res, 200, marketAnswer(owner, 200, id).body, { 'x-sandbox': 'true', 'x-request-id': id });
      return 200;
    }
    cache(key, hash, () => {
      const wasSentBack = own.status === 'ACTION_NEEDED';
      Object.assign(own, changes);
      if (wasSentBack) {
        own.status = 'PENDING_REVIEW';
        own.filed = false;
        toReview(reg);
      }
      return marketAnswer(owner, 200, id);
    }, res, id);
    if (own.status === 'PENDING_REVIEW') void publish(owner, 'channel.submitted');
    return res.statusCode;
  }

  function patchBrand(owner: Owner, body: Record<string, unknown>, sandbox: boolean, key: string | null, hash: string, res: ServerResponse, id: string): number {
    const reg = owner.reg;
    if (!reg) return fail(res, 404, 'RESOURCE_004', 'This account holds no US TEN_DLC market.', id);
    const compliance = (body.compliance ?? {}) as { brand?: Brand; campaign?: unknown };
    if (compliance.campaign !== undefined) return fail(res, 400, 'VALIDATION_001', 'Request validation failed', id, { 'compliance.campaign': ['Use PATCH /v3/channels/sms/US/TEN_DLC/campaigns/{campaignId} to change a campaign.'] });
    if (reg.brandInherit) return fail(res, 409, 'CONFLICT_025', 'This market runs on your organization\u2019s brand.', id);
    if (reg.brand.id && reg.status !== 'ACTION_NEEDED') return fail(res, 409, 'CONFLICT_025', 'A filed identity is changed only when the registration was sent back for correction.', id);
    const { vetting: _vetting, id: _brandId, inherit: _inherit, ...changes } = (compliance.brand ?? {}) as Brand;
    const merged = { ...reg.brand, ...changes } as Record<string, string>;
    const problems = details(validateBrand(merged, DEFAULT_SPEC).issues, 'compliance.');
    if (Object.keys(problems).length > 0) return fail(res, 400, 'VALIDATION_001', 'Request validation failed', id, problems);
    if (sandbox) {
      send(res, 200, marketAnswer(owner, 200, id).body, { 'x-sandbox': 'true', 'x-request-id': id });
      return 200;
    }
    cache(key, hash, () => {
      Object.assign(reg.brand, changes);
      return marketAnswer(owner, 200, id);
    }, res, id);
    return res.statusCode;
  }

  function mockState(): unknown {
    return {
      owners: owners.map((owner) => ({ profileId: owner.id, name: owner.name, scenario: owner.scenario, status: owner.reg?.status ?? null, reasonCode: owner.reg?.reasonCode ?? null, campaigns: owner.reg?.campaigns.map((campaign) => ({ id: campaign.id, status: campaign.status, filed: campaign.filed })) ?? [] })),
      webhook: webhook ? { url: webhook.url } : null,
      requests: requests.length,
    };
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      if (!res.headersSent) send(res, 500, { success: false, error: { code: 'SERVER_001', message: 'The mock failed.' } });
    });
  });
  const listening = Promise.withResolvers<void>();
  server.once('error', listening.reject);
  server.listen(options.port ?? 0, options.host ?? '127.0.0.1', listening.resolve);
  await listening.promise;
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : (options.port ?? 0);
  const ticker = options.tickMs
    ? setInterval(() => {
        for (const owner of owners) void advance(owner.id);
      }, options.tickMs)
    : undefined;
  ticker?.unref();

  return {
    url: `http://${options.host ?? '127.0.0.1'}:${port}`,
    port,
    server,
    requests,
    setWebhook(target) {
      webhook = target;
    },
    advance,
    state: mockState,
    async close() {
      clearInterval(ticker);
      await Promise.allSettled(deliveries);
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.MOCK_PORT ?? process.env.PORT ?? 4710);
  const secret = process.env.MOCK_WEBHOOK_SECRET;
  const target = process.env.MOCK_WEBHOOK_URL;
  const mock = await startMock({ port, webhook: secret && target ? { url: target, secret } : undefined, tickMs: process.env.MOCK_TICK_MS ? Number(process.env.MOCK_TICK_MS) : undefined });
  console.log(`Mock of Sent on ${mock.url}  (key ${MOCK_API_KEY})\nSet SENT_BASE_URL=${mock.url} and SENT_DM_API_KEY=${MOCK_API_KEY} to use it. Ctrl+C stops it.`);
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void mock.close().finally(() => process.exit(0)));
}
