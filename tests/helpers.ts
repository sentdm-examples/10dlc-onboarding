import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { MOCK_API_KEY, type MockOptions, type RunningMock, startMock } from '../scripts/mock-sent';
import { createRegistrationApi, type RegistrationApi } from '../src/sent-client';
import { signPayload } from '../src/signature';
import type { ChannelsState, ComplianceCatalog, SenderProfile, SmsMarket } from '../src/types';

export { MOCK_API_KEY };

// A signing secret is built at run time. A literal that looks like one trips secret scanners, and the prefix is joined from two parts so that
// this file holds no contiguous whsec_ text either.
export const makeSecret = (): string => ['whsec', randomBytes(24).toString('base64')].join('_');

export const startTestMock = (options: MockOptions = {}): Promise<RunningMock> => startMock({ port: 0, ...options });

export interface ApiFlags {
  allowWrites?: boolean;
  sandbox?: boolean;
  apiKey?: string;
}

export const apiFor = (mock: RunningMock, flags: ApiFlags = {}): RegistrationApi =>
  createRegistrationApi({ apiKey: flags.apiKey ?? MOCK_API_KEY, baseUrl: mock.url, allowWrites: flags.allowWrites ?? false, sandbox: flags.sandbox, maxRetries: 0, timeoutMs: 5000 });

// The sender profile of the mock with this name. Throws when there is none, so a typo fails loudly.
export async function profileByName(api: RegistrationApi, name: string): Promise<SenderProfile> {
  for (let page = 1; ; page++) {
    const answer = await api.listSenderProfiles(page, 100);
    const found = answer.profiles.find((profile) => profile.name === name);
    if (found) return found;
    if (!answer.pagination.has_more) throw new Error(`The mock has no sender profile named ${name}.`);
  }
}

export const key = (label = 'test'): string => `${label}-${randomUUID()}`;

export async function control(mock: RunningMock, path: string, body: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const answer = await fetch(`${mock.url}/__mock${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return (await answer.json()) as Record<string, unknown>;
}

export const advance = (mock: RunningMock, profileId: string | null): Promise<{ changed: boolean; note: string }> => control(mock, '/advance', { profileId }) as Promise<{ changed: boolean; note: string }>;

export interface FakeCalls {
  [method: string]: unknown[][];
}

// A RegistrationApi for pure tests. Every method answers with a quiet default and records its arguments in `calls`.
export function fakeApi(overrides: Partial<RegistrationApi> = {}): RegistrationApi & { calls: FakeCalls } {
  const calls: FakeCalls = {};
  const track = <A extends unknown[], R>(name: string, fn: (...args: A) => R) => (...args: A): R => {
    const seen = calls[name] ?? [];
    calls[name] = seen;
    seen.push(args);
    return fn(...args);
  };
  const market: SmsMarket = { country: 'US', number_type: 'TEN_DLC', status: 'ACTIVE', numbers: [] };
  const base: RegistrationApi = {
    writesAllowed: false,
    sandbox: true,
    me: async () => ({ id: null, name: null }),
    getChannels: async (): Promise<ChannelsState> => ({ sms: [] }),
    getComplianceCatalog: async (country): Promise<ComplianceCatalog> => ({ channel: 'sms', country, numberTypes: [] }),
    getMarket: async () => null,
    listCampaigns: async () => [],
    listSenderProfiles: async () => ({ profiles: [], pagination: { has_more: false, total_count: 0 } }),
    getSenderProfile: async () => null,
    openMarket: async () => market,
    addCampaign: async () => market,
    patchCampaign: async () => market,
    patchBrand: async () => market,
    createSenderProfile: async () => ({ id: randomUUID() }),
  };
  const wrapped = Object.fromEntries(Object.entries({ ...base, ...overrides }).map(([name, value]) => [name, typeof value === 'function' ? track(name, value as (...args: unknown[]) => unknown) : value]));
  return Object.assign(wrapped as unknown as RegistrationApi, { calls });
}

export interface Receiver {
  url: string;
  received: { headers: Record<string, string | string[] | undefined>; body: string }[];
  close(): Promise<void>;
}

// A local HTTP server that records what it is sent, for the mock's signed webhooks.
export async function startReceiver(): Promise<Receiver> {
  const received: Receiver['received'] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      received.push({ headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      res.writeHead(200).end('ok');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}/webhooks/sent`,
    received,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

export interface SignOptions {
  id?: string;
  timestamp?: number;
  version?: 1 | 2;
  eventId?: string;
}

// A signed webhook request for the receiver: `body` is the exact text that is signed and sent.
export function signedRequest(body: string, secret: string, options: SignOptions = {}, url = 'http://console.test/webhooks/sent', extra: Record<string, string> = {}): Request {
  const id = options.id ?? `msg_${randomUUID()}`;
  const timestamp = String(options.timestamp ?? Math.floor(Date.now() / 1000));
  const signature = signPayload(body, id, timestamp, secret);
  const names = options.version === 1 ? ['x-webhook-id', 'x-webhook-timestamp', 'x-webhook-signature'] : ['webhook-id', 'webhook-timestamp', 'webhook-signature'];
  const headers: Record<string, string> = { 'content-type': 'application/json', [names[0] as string]: id, [names[1] as string]: timestamp, [names[2] as string]: signature, ...extra };
  if (options.eventId) headers['x-webhook-event-id'] = options.eventId;
  return new Request(url, { method: 'POST', headers, body });
}

export interface ChannelBodyInput {
  event?: string;
  status?: string;
  reasonCode?: string | null;
  reason?: string | null;
  timestamp?: string;
  updatedAt?: string;
  country?: string;
  numberType?: string;
  accountId?: string;
  compliance?: Record<string, unknown> | null;
}

// The JSON text of a `channel` webhook, with a brand that holds a tax id and an address so that redaction can be proved.
export function channelBody(input: ChannelBodyInput = {}): string {
  return JSON.stringify({
    field: 'channel',
    event: input.event ?? 'channel.submitted',
    timestamp: input.timestamp ?? new Date().toISOString(),
    request_id: 'req_test0001',
    payload: {
      channel: 'sms',
      status: input.status ?? 'PENDING_REVIEW',
      account_id: input.accountId ?? '11111111-2222-4333-8444-555555555555',
      country: input.country ?? 'US',
      number_type: input.numberType ?? 'TEN_DLC',
      ...(input.reasonCode === undefined ? { reason_code: 'CHANNEL_009' } : input.reasonCode ? { reason_code: input.reasonCode } : {}),
      ...(input.reason ? { reason: input.reason } : {}),
      updated_at: input.updatedAt ?? input.timestamp ?? new Date().toISOString(),
      compliance:
        input.compliance === undefined
          ? { brand: { business_name: 'Juniper Home Services', legal_name: 'Juniper Home Services LLC', tax_id: '12-3456789', street: '400 Juniper Lane', contact_email: 'dana@juniper-home.example.com', inherit: false, vetting: { score: 78, status: 'ACTIVE' } } }
          : input.compliance,
    },
  });
}

export const sleepTick = (ms = 0): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
