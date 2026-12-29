import Sent, { APIConnectionError, APIError } from '@sentdm/sentdm';
import { parseCatalog } from './catalog';
import { SentApiError, WritesDisabledError } from './errors';
import type { Campaign, ChannelsState, ComplianceCatalog, MarketCompliance, SenderProfile, SenderProfilePage, SmsMarket } from './types';

// The only file that imports the Sent SDK. Everything else talks to the `RegistrationApi` interface below, so a test can hand it a fake and the
// offline mock of Sent can stand in by changing the base URL.
//
// Reads are free of side effects. Writes (`openMarket`, `addCampaign`, `patchCampaign`, `patchBrand`, `createSenderProfile`) file or change a
// registration, which cannot be taken back once The Campaign Registry holds it. A client is read only unless it is created with
// `allowWrites: true`, and then a write sent with `sandbox: true` asks Sent to validate and simulate it without applying it.

export interface WriteOptions {
  // Send as this sender profile (the x-profile-id header of an organization key).
  profileId?: string;
  // A fresh key per operation. Sent replays a stored success for 24 hours when the key is reused with the same body.
  idempotencyKey: string;
}

export interface OpenMarketRequest extends WriteOptions {
  country: string;
  numberType: string;
  // `{ brand, campaign }` for US TEN_DLC. Each is the fields to register or `{ inherit: true }`.
  compliance: Record<string, unknown>;
}

export interface CreateProfileRequest {
  name: string;
  shortName: string;
  idempotencyKey: string;
}

export interface RegistrationApi {
  readonly writesAllowed: boolean;
  readonly sandbox: boolean;
  me(): Promise<{ id: string | null; name: string | null }>;
  getChannels(profileId?: string): Promise<ChannelsState>;
  getComplianceCatalog(country: string, profileId?: string): Promise<ComplianceCatalog>;
  // Null when the account holds no such market (404).
  getMarket(country: string, type: string, profileId?: string): Promise<SmsMarket | null>;
  listCampaigns(profileId?: string): Promise<Campaign[]>;
  listSenderProfiles(page: number, pageSize: number): Promise<SenderProfilePage>;
  getSenderProfile(id: string): Promise<SenderProfile | null>;
  openMarket(request: OpenMarketRequest): Promise<SmsMarket>;
  addCampaign(fields: Record<string, unknown>, options: WriteOptions): Promise<SmsMarket>;
  patchCampaign(campaignId: string, fields: Record<string, unknown>, options: WriteOptions): Promise<SmsMarket>;
  patchBrand(country: string, type: string, brand: Record<string, unknown>, options: WriteOptions): Promise<SmsMarket>;
  createSenderProfile(request: CreateProfileRequest): Promise<SenderProfile>;
}

export interface RegistrationApiOptions {
  apiKey: string;
  baseUrl?: string;
  allowWrites?: boolean;
  // Add `"sandbox": true` to every write, so that Sent validates it and applies nothing. Default true.
  sandbox?: boolean;
  timeoutMs?: number;
  maxRetries?: number;
}

interface Envelope<T> {
  success?: boolean;
  data?: T | null;
  error?: { code?: string; message?: string; details?: Record<string, string[]> | null; doc_url?: string | null } | null;
  meta?: { request_id?: string };
}

const MARKET = (country: string, type: string): string => `/v3/channels/sms/${encodeURIComponent(country)}/${encodeURIComponent(type)}`;
const TEN_DLC_CAMPAIGNS = '/v3/channels/sms/US/TEN_DLC/campaigns';

export function toSentApiError(error: unknown): SentApiError {
  if (error instanceof SentApiError) return error;
  if (error instanceof APIConnectionError) return new SentApiError({ status: null, code: null, message: `Sent could not be reached: ${error.message}` });
  if (error instanceof APIError) {
    const body = (error.error ?? {}) as Envelope<unknown> & { message?: string };
    const inner = body.error ?? null;
    return new SentApiError({
      status: error.status ?? null,
      code: inner?.code ?? null,
      message: inner?.message ?? body.message ?? error.message,
      details: inner?.details ?? null,
      requestId: body.meta?.request_id ?? error.headers?.get('x-request-id') ?? null,
      docUrl: inner?.doc_url ?? null,
    });
  }
  return new SentApiError({ status: null, code: null, message: error instanceof Error ? error.message : String(error) });
}

export function createRegistrationApi(options: RegistrationApiOptions): RegistrationApi {
  const client = new Sent({ apiKey: options.apiKey, baseURL: options.baseUrl ?? null, maxRetries: options.maxRetries ?? 2, timeout: options.timeoutMs ?? 30_000 });
  const writesAllowed = options.allowWrites === true;
  const sandbox = options.sandbox ?? true;

  const scope = (profileId?: string): Record<string, string> => (profileId ? { 'x-profile-id': profileId } : {});

  async function read<T>(path: string, profileId?: string, query?: object): Promise<T | null> {
    try {
      const body = await client.get<Envelope<T>>(path, { headers: scope(profileId), query });
      return body.data ?? null;
    } catch (error) {
      throw toSentApiError(error);
    }
  }

  // A read that answers 404 for "you hold nothing there" is null.
  async function readOrNull<T>(path: string, profileId?: string): Promise<T | null> {
    try {
      return await read<T>(path, profileId);
    } catch (error) {
      if (error instanceof SentApiError && error.status === 404) return null;
      throw error;
    }
  }

  async function write<T>(operation: string, method: 'post' | 'patch', path: string, body: Record<string, unknown>, headers: Record<string, string>): Promise<T> {
    if (!writesAllowed) throw new WritesDisabledError(operation);
    try {
      const payload = sandbox ? { ...body, sandbox: true } : body;
      // A write is sent once by the SDK. The idempotency key makes a retry by the caller safe, and the SDK would also retry a 409, which is not transient.
      const { data: answer, response } = await client[method]<Envelope<T>>(path, { body: payload, headers, maxRetries: 0 }).withResponse();
      // Sent says it detected sandbox mode with X-Sandbox: true. An answer without it may mean the request was applied, so it is an error and not a result.
      if (sandbox && response.headers.get('x-sandbox') !== 'true') {
        throw new SentApiError({ status: response.status, code: 'SANDBOX_NOT_CONFIRMED', message: `${operation} was sent with sandbox true, but Sent did not answer with X-Sandbox: true, so it may have been applied. Check the account before you try again.`, requestId: response.headers.get('x-request-id') });
      }
      if (answer.data == null) throw new SentApiError({ status: null, code: null, message: `${operation} answered without data.` });
      return answer.data;
    } catch (error) {
      throw toSentApiError(error);
    }
  }

  const writeHeaders = (opts: WriteOptions): Record<string, string> => ({ ...scope(opts.profileId), 'Idempotency-Key': opts.idempotencyKey });

  return {
    writesAllowed,
    sandbox,
    async me() {
      const data = await read<{ id?: string; name?: string }>('/v3/me');
      return { id: data?.id ?? null, name: data?.name ?? null };
    },
    async getChannels(profileId) {
      return (await read<ChannelsState>('/v3/channels', profileId)) ?? {};
    },
    async getComplianceCatalog(country, profileId) {
      return parseCatalog(await read<unknown>(`/v3/channels/sms/${encodeURIComponent(country)}/compliance`, profileId));
    },
    getMarket: (country, type, profileId) => readOrNull<SmsMarket>(MARKET(country, type), profileId),
    async listCampaigns(profileId) {
      return (await readOrNull<Campaign[]>(TEN_DLC_CAMPAIGNS, profileId)) ?? [];
    },
    async listSenderProfiles(page, pageSize) {
      const data = await read<{ sender_profiles?: SenderProfile[]; pagination?: SenderProfilePage['pagination'] }>('/v3/sender-profiles', undefined, { page, page_size: pageSize });
      return { profiles: data?.sender_profiles ?? [], pagination: data?.pagination ?? {} };
    },
    getSenderProfile: (id) => readOrNull<SenderProfile>(`/v3/sender-profiles/${encodeURIComponent(id)}`),
    openMarket: (request) => write<SmsMarket>('Opening a market', 'post', '/v3/channels/sms', { country: request.country, number_type: request.numberType, compliance: request.compliance }, writeHeaders(request)),
    addCampaign: (fields, opts) => write<SmsMarket>('Adding a campaign', 'post', TEN_DLC_CAMPAIGNS, fields, writeHeaders(opts)),
    patchCampaign: (campaignId, fields, opts) => write<SmsMarket>('Changing a campaign', 'patch', `${TEN_DLC_CAMPAIGNS}/${encodeURIComponent(campaignId)}`, fields, writeHeaders(opts)),
    patchBrand: (country, type, brand, opts) => write<SmsMarket>('Correcting a brand', 'patch', MARKET(country, type), { compliance: { brand } satisfies MarketCompliance }, writeHeaders(opts)),
    createSenderProfile: (request) => write<SenderProfile>('Creating a sender profile', 'post', '/v3/sender-profiles', { name: request.name, short_name: request.shortName }, { 'Idempotency-Key': request.idempotencyKey }),
  };
}
