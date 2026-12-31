# Security

What the code checks, and where.

## A real key never writes

A registration filed with The Campaign Registry cannot be taken back, so the console files only into the offline mock. With a real key it sends no write at all, except a sandbox write when you set `CONSOLE_SANDBOX_WRITES=true`. That setting is opt in and off by default, and neither `render.yaml`, `vercel.json`, the Dockerfile nor the Vercel button sets it, so a first deploy sends no write of any kind. A test in `tests/deploy.test.ts` keeps it out of those files.

| Protection | Where | Result |
| --- | --- | --- |
| The client is read only unless it is made with `allowWrites: true` | `createRegistrationApi` in `src/sent-client.ts` | Every write method throws `WritesDisabledError` before a request leaves the process. |
| Writes are allowed only in demo mode, or in live mode with `CONSOLE_SANDBOX_WRITES=true`, and never when `CONSOLE_READ_ONLY` is `true`. In live mode the client always sends `sandbox: true` | `createRuntime` in `src/runtime.ts` | A real key gets a read only client, or a client whose every write is a simulation. |
| A write route answers `403` with `writes_disabled` when writes are not allowed | `createApiHandler` in `src/api.ts` | The page shows the request as a curl command with `sandbox` set, to copy. |
| A write carries `sandbox: true` unless the client is made with `sandbox: false` | `src/sent-client.ts` | A library user who forgets the flag sends a simulation. |
| A sandbox write that Sent does not answer with `X-Sandbox: true` is an error | `src/sent-client.ts` | If Sent ever applied a request that was meant as a simulation, the client says so with `SANDBOX_NOT_CONFIRMED` and the account can be checked at once. |
| Every write carries an `Idempotency-Key` | `src/onboard.ts`, `src/sent-client.ts` | A retry after a lost answer cannot register twice. |
| Input is validated against the catalog before anything is sent | `registerTenDlc` and `fixCampaign` in `src/onboard.ts` | A request Sent is certain to refuse never leaves the process. |

## The console

| Protection | Where | Result |
| --- | --- | --- |
| A live key in production with no `CONSOLE_PASSWORD` locks the console | `isLocked` in `src/api.ts` | Protected routes answer `503` and the pages say what to set. |
| One shared password, compared after hashing both sides | `samePassword` in `src/sessions.ts` | The time taken does not say where the guess differs. |
| The session cookie holds an expiry and an HMAC signature, and names nobody | `createSessionCodec` in `src/sessions.ts` | It is `HttpOnly`, `SameSite=Lax`, `Secure` on https, and lasts 12 hours. |
| `SESSION_SECRET` must be at least 32 characters when a password is set | `loadConfig` in `src/config.ts` | The server does not start with a short one. |
| A state changing request whose `Origin` is another site is refused | `sameOrigin` in `src/http.ts`, used by `src/api.ts` | `403`. This is the CSRF check. |
| Rate limits for each client address: reads 240, writes 30 and webhooks 600 a minute, sign in 10 attempts in 10 minutes | `createLimiter` in `src/rate-limiter.ts`, built in `src/runtime.ts` | `429`, and `Retry-After` on the console API. |
| The client address comes from `X-Forwarded-For` only when `TRUST_PROXY` says how many proxies write it, counted from the right | `clientAddress` in `src/http.ts` | A client cannot choose its own address. Otherwise every client shares one. |
| A request body is read as a stream and stops at 100,000 bytes | `readBytes` in `src/http.ts` | `413`. |
| Field names, text length, list sizes and ids are checked | `brandOf`, `campaignOf`, `profileOf` and `text` in `src/api.ts` | `400`. Brand field names are lowercase letters and underscores, campaign fields must be in an allowed list, a profile id and a campaign id must be UUIDs, and text is at most 5,000 characters. |
| An unexpected failure answers without detail | `src/next-handler.ts`, `src/api.ts` | `500` with a fixed sentence. The detail stays in the server log. |

## The webhook

| Check | Where | Result |
| --- | --- | --- |
| The method is `POST` | `receiveWebhook` in `src/webhook.ts` | `405` with `Allow: POST`. |
| A signing secret is configured | `receiveWebhook` | `503`. The route never accepts an unsigned request because a secret is missing. |
| The rate limit and the body size cap | `receiveWebhook`, `readBytes` | `429` and `413`. |
| The signature headers are complete, the timestamp is within 300 seconds of the clock, and the HMAC-SHA256 of `id.timestamp.body` over the raw bytes matches | `verifyWebhook` in `src/signature.ts` | `401` with one message for every failure. |
| The signature is compared in constant time against every configured secret and every space separated candidate | `verifyWebhook` | The time taken does not say which secret matched, so a secret can rotate. |
| Nothing is parsed before the signature is verified | `receiveWebhook` | A forged body never reaches `JSON.parse`. |
| A delivery that is not a `channel` event | `parseChannelEvent` in `src/events.ts` | `200` and ignored, so Sent does not retry it. |
| The event is new | `EventStore.record` in `src/store.ts`, `src/postgres-store.ts` | A repeat is a no-op and answers `duplicate: true`. The key is the signed `webhook-id` of a version 2 delivery, and `v1:` plus the SHA-256 of the raw body for a version 1 delivery. |

In a version 1 delivery `x-webhook-event-id` is outside the signature, so anyone between Sent and this route can change it. `receiveWebhook` does not read it. A version 1 event is claimed under `v1:` plus the SHA-256 of the signed body, so a replay with another event id header is still a duplicate, and a delivery without that header is accepted.

## Headers

`next.config.ts` sets these on every page and route:

| Header | Value |
| --- | --- |
| `Content-Security-Policy` | `default-src 'self'`, scripts, styles, images, fonts and connections from the same origin only, `frame-ancestors 'none'`, `base-uri 'self'`, `form-action 'self'` and `object-src 'none'`. Next.js writes its hydration data as inline scripts, so script and style also allow inline. Development adds what React refresh needs. |
| `X-Content-Type-Options` | `nosniff` |
| `X-Frame-Options` | `DENY` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | camera, microphone and geolocation off |

`poweredByHeader` is off, and every JSON answer carries `Cache-Control: no-store`.

## What is stored

1. Redacted `channel` events, under their `webhook-id`: the event, the status, the reason code and reason, the market, and for the brand only its name, whether it is inherited and its vetting. `redactEvent` in `src/events.ts` drops the tax id, the address and the contact. At most 500 events are kept.
2. The memory store keeps them in one process. The Postgres store keeps them in the table `channel_events`, created at start under a transaction scoped advisory lock.
3. The wizard keeps a draft in the session storage of the browser of the person filling it in, so a reload does not lose it. The server does not store it.

## What is not stored

1. The Sent API key. It is read from `SENT_DM_API_KEY`, used in memory, and never written to a log, an error message or a page. The mock's key is public and says so.
2. The webhook signing secret, beyond the environment of the process.
3. Tax ids, addresses and contacts from a webhook, and from the wizard on the server.
4. The console password, which is only compared against.

`.env` is in `.gitignore`, `.dockerignore` and `.vercelignore`. The demo removes `DATABASE_URL`, `POSTGRES_URL`, `CONSOLE_PASSWORD`, `SESSION_SECRET` and `CONSOLE_READ_ONLY` from the environment it passes on, so a demo never touches a real database or password. The signing secret of a demo run is built from random bytes at start.

## Related

- [Architecture](architecture.md)
- [Going live](going-live.md)
- [How do I follow 10DLC status changes with webhooks or polling?](how-do-i-follow-10dlc-status-changes-with-webhooks-or-polling.md)
- [Webhook security](https://docs.sent.dm/start/webhooks/signature-verification), the Sent page the signature check follows
