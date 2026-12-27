import { randomUUID } from 'node:crypto';
import { signPayload } from '../../src/signature';
import { WEBHOOK_SECRET } from './env';

// A `channel` webhook as Sent posts it, signed the way Sent signs it: HMAC-SHA256 over the id, the timestamp and the raw bytes, with the secret of the endpoint.

export interface EventInput {
  event?: string;
  status?: string;
  accountId?: string;
  reasonCode?: string;
  reason?: string;
  at?: Date;
}

export function channelBody(input: EventInput = {}): string {
  const at = (input.at ?? new Date()).toISOString();
  return JSON.stringify({
    field: 'channel',
    event: input.event ?? 'channel.submitted',
    timestamp: at,
    request_id: `req_${randomUUID().slice(0, 12)}`,
    payload: {
      channel: 'sms',
      status: input.status ?? 'PENDING_REVIEW',
      account_id: input.accountId ?? 'aaaaaaaa-1111-4222-8333-444444444444',
      country: 'US',
      number_type: 'TEN_DLC',
      reason_code: input.reasonCode ?? 'CHANNEL_009',
      reason: input.reason ?? 'The campaign is with the registry.',
      updated_at: at,
    },
  });
}

export interface Signed {
  headers: Record<string, string>;
  data: Buffer;
  id: string;
}

export function sign(body: string, options: { id?: string; timestamp?: number; secret?: string } = {}): Signed {
  const id = options.id ?? `msg_${randomUUID()}`;
  const timestamp = String(options.timestamp ?? Math.floor(Date.now() / 1000));
  return {
    id,
    data: Buffer.from(body, 'utf8'),
    headers: { 'content-type': 'application/json', 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signPayload(body, id, timestamp, options.secret ?? WEBHOOK_SECRET) },
  };
}
