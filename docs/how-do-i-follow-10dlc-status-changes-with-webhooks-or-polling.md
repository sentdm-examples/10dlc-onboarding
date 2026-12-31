# How do I follow 10DLC status changes with webhooks or polling?

Subscribe a webhook to the `channel` event family, verify each delivery over the raw bytes, and apply the event to the state of its market. Where you cannot receive a webhook, poll `GET /v3/channels/sms/US/TEN_DLC` with `watchMarket`.

Run the snippets from the root of this repository.

## 1. Know the `channel` event

A `channel` event is about one market, not the account. `payload.country`, `payload.number_type` and `payload.sender_value` say which. Two fields answer two questions: `event` says what happened, and `payload.status` says whether the market can send. They move independently. A resubmission against a market that is already live arrives as `channel.submitted` carrying `ACTIVE`. Route on `event` and read `status` for the current state.

| `event` | What happened |
| --- | --- |
| `channel.submitted` | The request is filed. It fires for a first filing and for a resubmission. |
| `channel.changes_requested` | Something needs correcting and nothing progresses until you act. |
| `channel.approved` | The carriers elected the campaign and the sender is being acquired. |
| `channel.rejected` | The registry rejected the campaign, or a sender still being set up was withdrawn. |
| `channel.activated` | The sender is live. |
| `channel.deactivated` | The sender stopped working. The event carries the reason. |
| `channel.removed` | Sent removed a sender that had been approved. |

`payload.status` is one of `PROVISIONING`, `PENDING_REVIEW`, `ACTION_NEEDED`, `ACTIVE` and `INACTIVE`. Branch on `payload.reason_code` and not on `payload.reason`. WhatsApp numbers publish on the same family with `payload.channel` set to `whatsapp`, so `isTenDlcEvent` keeps only the US `TEN_DLC` ones.

## 2. Register the webhook

Create it with `POST /v3/webhooks`. `event_types` takes `channel`, and `is_inheritable: true` on your organization's webhook also delivers every sender profile's events to the same address, signed with the same secret.

```json
{
  "display_name": "10DLC status",
  "endpoint_url": "https://your-host.example.com/webhooks/sent",
  "event_types": ["channel"],
  "is_inheritable": true
}
```

The signing secret is shown once, on creation or rotation. `npm run setup:webhook` creates this webhook and saves the secret, as [Going live](going-live.md) describes. For an inheritable webhook, `payload.account_id` is the profile for a profile's event and your organization otherwise, so map it to your customer.

## 3. Verify, deduplicate, store

Version 2 deliveries carry `webhook-id`, `webhook-timestamp` and `webhook-signature`. The signature is HMAC-SHA256 over `{webhook-id}.{webhook-timestamp}.{raw body}`. `receiveWebhook` does the checks in this order:

1. It reads the body as bytes, up to 100,000 of them, before anything parses it.
2. `verifyWebhook` checks the headers, rejects a timestamp more than 300 seconds from now (the replay window), and compares the signature against every configured secret and every space separated signature, so a secret can rotate without refused deliveries.
3. It answers `401` with one message that says nothing about why, for any failure.
4. It parses the body. `parseChannelEvent` returns `null` for anything that is not a `channel` event, and the delivery still gets a `200` so Sent does not retry it.
5. It records the redacted event under `webhook-id`, which is identical on every attempt at one event. A version 1 delivery signs the id of the webhook and not of the event, and its `x-webhook-event-id` header is unsigned, so it is recorded under `v1:` plus the SHA-256 of the raw body instead. A repeat is a no-op and answers `duplicate: true`.

This script signs a delivery the way Sent does and sends it twice:

```ts
import { createMemoryStore, signPayload } from './src/index';
import { createLimiter } from './src/rate-limiter';
import { receiveWebhook } from './src/webhook';

const secret = Buffer.from('a fictional signing key for this page').toString('base64');
const store = createMemoryStore();
const deps = { secrets: [secret], store, limiter: createLimiter(600, 60_000), trustProxy: false };

const body = JSON.stringify({
  field: 'channel',
  event: 'channel.approved',
  timestamp: new Date().toISOString(),
  payload: { channel: 'sms', status: 'PROVISIONING', reason_code: 'CHANNEL_010', account_id: 'org', country: 'US', number_type: 'TEN_DLC' },
});
const id = 'msg_docs_example_1';
const timestamp = String(Math.floor(Date.now() / 1000));
const send = () =>
  receiveWebhook(
    new Request('http://127.0.0.1/webhooks/sent', {
      method: 'POST',
      headers: { 'webhook-id': id, 'webhook-timestamp': timestamp, 'webhook-signature': signPayload(body, id, timestamp, secret) },
      body,
    }),
    deps,
  );
console.log(await (await send()).json());
console.log(await (await send()).json());
```

The first answer is `{ ok: true, duplicate: false }` and the second is `{ ok: true, duplicate: true }`. In the app, `app/webhooks/sent/route.ts` hands every request to the same function through the runtime, with the secrets from `SENT_DM_WEBHOOK_SECRET` (several, separated by commas, while one rotates).

## 4. Apply the events to a state

`applyChannelEvent` folds events into a `MarketState`: the status, the reason code, the stage a person should understand from them, and a timeline. An event older than the last one applied is ignored, so a late delivery cannot take the market back. A move the docs do not list is applied anyway and marked `documented: false`, because Sent's answer is the truth.

```ts
import { applyChannelEvent, createMemoryStore, initialState, parseChannelEvent } from './src/index';

const store = createMemoryStore();
const event = parseChannelEvent({
  field: 'channel',
  event: 'channel.activated',
  timestamp: new Date().toISOString(),
  payload: { channel: 'sms', status: 'ACTIVE', account_id: 'org', country: 'US', number_type: 'TEN_DLC', sender_value: '+12125550100' },
});
if (event) await store.record('msg_docs_example_2', event, new Date());

let state = initialState(null);
for (const stored of [...(await store.list(100))].reverse()) state = applyChannelEvent(state, stored.event);
console.log(state.status, state.stage.label, state.history.length);
```

## 5. Poll when no webhook can reach you

`watchMarket` reads the market on an interval and reports the changes between two reads: the market status, its reason code and each campaign status. It is described with a full example in [How long does 10DLC approval take?](how-long-does-10dlc-approval-take.md). The status board reads the same data on demand, with `buildBoard`.

## Related

- [How long does 10DLC approval take?](how-long-does-10dlc-approval-take.md)
- [Why is my 10DLC campaign in ACTION_NEEDED?](why-is-my-10dlc-campaign-in-action-needed.md)
- [How do I register 10DLC campaigns for each customer of a platform?](how-do-i-register-10dlc-campaigns-for-each-customer-of-a-platform.md)
- [Security](security.md), for what the receiver stores
- [Events Reference](https://docs.sent.dm/start/webhooks/event-types), for the `channel` payload and the delivery headers
- [Webhook security](https://docs.sent.dm/start/webhooks/signature-verification)
- [Create a webhook](https://docs.sent.dm/reference/api/webhooks/SentDmServicesEndpointsCustomerAPIv3WebhooksCreateWebhookEndpoint)
- [Managing channels](https://docs.sent.dm/start/guides/managing-channels), for the status and reason code tables
