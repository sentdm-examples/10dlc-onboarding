import type { ChannelEvent, MarketCompliance } from './types';

// Reads the body of a `channel` webhook ("Events Reference", `channel`). The body is `{ field, event, timestamp, request_id?, payload }`, and the payload names one
// market: `payload.country`, `payload.number_type` and `payload.sender_value` say which, and `payload.status` says whether it can send. Anything else (a message
// status, a template decision, a contact change) is not about registration, so it parses to null.

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

export function parseChannelEvent(raw: unknown): ChannelEvent | null {
  if (!isObject(raw) || raw.field !== 'channel' || !isObject(raw.payload)) return null;
  const event = text(raw.event);
  const timestamp = text(raw.timestamp);
  if (!event || !timestamp || Number.isNaN(Date.parse(timestamp))) return null;
  const payload = raw.payload;
  return {
    event,
    timestamp,
    requestId: text(raw.request_id),
    channel: text(payload.channel) ?? 'sms',
    status: text(payload.status),
    accountId: text(payload.account_id),
    country: text(payload.country),
    numberType: text(payload.number_type),
    senderValue: text(payload.sender_value),
    reasonCode: text(payload.reason_code),
    reason: text(payload.reason),
    updatedAt: text(payload.updated_at),
    compliance: isObject(payload.compliance) ? (payload.compliance as MarketCompliance) : null,
  };
}

export const isTenDlcEvent = (event: ChannelEvent): boolean => event.channel === 'sms' && event.country === 'US' && event.numberType === 'TEN_DLC';

// What the console keeps of a webhook: no tax id, no address and no contact. The brand's name, whether it is inherited and its vetting are what the timeline needs.
export function redactEvent(event: ChannelEvent): ChannelEvent {
  const brand = event.compliance?.brand;
  return { ...event, compliance: brand ? { brand: { business_name: brand.business_name, inherit: brand.inherit, vetting: brand.vetting } } : null };
}
