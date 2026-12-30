# Architecture

The repository is a TypeScript library in `src/` with no dependency on Next.js, an offline mock of Sent in `scripts/mock-sent.ts`, and a Next.js console that calls the library. This page says which file decides what.

## Layers

```text
Sent API  <--  sent-client.ts (the only file that imports the Sent SDK, read only unless allowWrites)
                   |
        board, onboard, poll, explain, lifecycle, validate   (the library)
                   |
        api.ts (route table), webhook.ts, runtime.ts           (the server side of the console)
                   |
        app/ and components/ (pages)  <--  lib/client/ (fetch wrapper, session, hooks)
```

Every other file talks to the `RegistrationApi` interface, so a test hands it a fake and the mock of Sent stands in by changing the base URL.

## The library, file by file

| File | Decides |
| --- | --- |
| `src/index.ts` | The public surface of the library. |
| `src/types.ts` | The shapes of Sent's v3 API that the code reads and writes, and the status lists. |
| `src/catalog.ts` | Reads the compliance catalog into typed field specs and picks the `TEN_DLC` brand and campaign rules. |
| `src/catalog-fixtures.ts` | The bundled US and GB catalogs, used by the checklist when no account is connected. |
| `src/validate.ts` | `validateBrand` and `validateCampaign`: errors Sent would refuse and warnings from the guides. |
| `src/requests.ts` | Builds the request bodies, the preview of a request and its curl command. |
| `src/sent-client.ts` | The Sent client and the write guard. A client is read only unless it is made with `allowWrites: true`. |
| `src/onboard.ts` | The register and fix flows: validate first, send with an idempotency key. |
| `src/lifecycle.ts` | The state machine: stages, documented moves, `applyChannelEvent`, `diffMarket`, campaign editability. |
| `src/explain.ts` | Plain words for each status, reason code, vetting status and API error. |
| `src/board.ts` | `buildBoard`: one row for each market of the organization and of each sender profile, from GET requests. |
| `src/checklist.ts` | The checklist made from the catalog, plus the items the registration guide adds. |
| `src/facts.ts` | The time and cost facts from the Sent docs, each with its page. |
| `src/wizard.ts` | The wizard steps, the field labels, the sample draft and the step of each finding. |
| `src/poll.ts` | `watchMarket` and `waitForStatus`: polling for hosts that cannot receive a webhook. |
| `src/events.ts` | `parseChannelEvent`, `isTenDlcEvent` and `redactEvent` for the `channel` webhook. |
| `src/signature.ts` | The Standard Webhooks signature check over raw bytes, with the replay window. |
| `src/webhook.ts` | `receiveWebhook`: verify, parse, deduplicate on `webhook-id` (version 1: a hash of the body), store. |
| `src/store.ts` | The event store interface and the memory store. |
| `src/postgres-store.ts` | The Postgres store, shared by every instance. |
| `src/config.ts` | Reads the environment and decides the mode. |
| `src/runtime.ts` | Builds the client, the store, the limiters and the two handlers once for each process. |
| `src/api.ts` | The route table of the console API, with the origin check, rate limits and access rules. |
| `src/http.ts` | Body reading with a size cap, client address, origin and CSRF helpers. |
| `src/sessions.ts` | The signed session cookie and the password comparison. |
| `src/rate-limiter.ts` | A fixed window limiter with lazy expiry. |
| `src/errors.ts` | `SentApiError`, `WritesDisabledError` and `ConfigError`. |
| `src/next-handler.ts` | Connects a Next.js route file to the runtime and hides error detail. |
| `scripts/mock-sent.ts` | The offline mock of Sent with scripted lifecycles and signed webhooks. |
| `scripts/demo.ts` | Starts the mock and the console together. |
| `scripts/board.ts` | The `npm run board` command: prints the status board, read only. |
| `scripts/setup.ts` | The `npm run setup:webhook` command: registers the webhook. |
| `scripts/lint-prose.ts` | The prose check that `npm run lint:prose` runs. |

## The console

| Page | Path | File |
| --- | --- | --- |
| Status board | `/` | `app/page.tsx`, `components/BoardView.tsx` |
| Registration wizard | `/onboard` | `app/onboard/page.tsx`, `components/Wizard.tsx` |
| Checklist | `/checklist` | `app/checklist/page.tsx`, `components/ChecklistView.tsx` |
| Campaign editor | `/campaigns` | `app/campaigns/page.tsx`, `components/CampaignEditor.tsx` |
| Activity | `/activity` | `app/activity/page.tsx`, `components/ActivityView.tsx` |
| Sign in | `/sign-in` | `app/sign-in/page.tsx`, `components/SignInForm.tsx` |

Other files: `app/api/[...path]/route.ts` hands every `/api` request to the route table, `app/webhooks/sent/route.ts` receives the webhook, `app/healthz/route.ts` answers liveness without calling Sent, `components/Shell.tsx` is the page frame and navigation, `components/MockPanel.tsx` holds the controls for the mock (shown only against it), `components/FactsPanel.tsx` shows the time and cost facts of the docs, `components/Field.tsx` and `components/Pill.tsx` are the form field and status pill, and `lib/client/` holds the fetch wrapper, the session context, the polling hook and the status tones.

## Three modes

`src/config.ts` picks the mode from the key and the address.

| Mode | When | What the console does |
| --- | --- | --- |
| `unconfigured` | No `SENT_DM_API_KEY` | Says what to set and shows the checklist from the bundled catalog. |
| `demo` | A key, and `SENT_BASE_URL` on a loopback address, which is the mock | Reads and writes, because writes land in the mock. |
| `live` | A key for a real account | Reads only. With `CONSOLE_SANDBOX_WRITES=true` it also sends each write with `sandbox: true`, so Sent validates it and files nothing. |

## The write guard

A registration cannot be taken back once it is with The Campaign Registry, so a real key never files one from the console. Four layers enforce it:

1. `src/runtime.ts` makes the client with `allowWrites` only in demo mode, or in live mode when `CONSOLE_SANDBOX_WRITES` is `true`, and only when `CONSOLE_READ_ONLY` is not `true`. In live mode the client is made with `sandbox: true`, always.
2. `src/sent-client.ts` throws `WritesDisabledError` from every write method of a client that has no `allowWrites`, before any request leaves the process.
3. A write sent with `sandbox: true` is an error unless Sent answers with `X-Sandbox: true`: an answer without it may mean the request was applied, and the client says so with `SANDBOX_NOT_CONFIRMED`.
4. `src/api.ts` answers `403` with `writes_disabled` on a write route when writes are not allowed, and the pages show the request as a curl command with `sandbox` set, to copy.

## Data flow

1. A page calls `/api/...` with `lib/client/api.ts`.
2. `src/api.ts` checks the origin, takes a rate limit slot, and checks the session. A live key with no `CONSOLE_PASSWORD` in production answers `503`.
3. The handler calls the library with the client from `src/runtime.ts`: reads for the board and the market, `registerTenDlc` and `fixCampaign` for writes in demo mode.
4. Sent, or the mock, answers. `src/explain.ts` and `src/lifecycle.ts` turn the status into stages and plain words.
5. A `channel` webhook reaches `app/webhooks/sent/route.ts`, then `receiveWebhook`: signature, parse, redact, store once under `webhook-id` (version 1: a hash of the body). The activity page reads the store and folds the events with `applyChannelEvent`.

## The state machine

A market has one of five statuses, and `stageOf` turns the status and reason code into a stage a person understands.

| Status | Reason code | Stage | Waiting on |
| --- | --- | --- | --- |
| none held | none | Not started | You |
| `PROVISIONING` | `CHANNEL_011` | Sent is setting it up | Sent |
| `PROVISIONING` | `CHANNEL_010` | Getting a number | Sent |
| `ACTION_NEEDED` | `CHANNEL_001` | Information needed | You |
| `ACTION_NEEDED` | `CHANNEL_002` | Correction needed | You |
| `ACTION_NEEDED` | `CHANNEL_003` | Rejected | You |
| `ACTION_NEEDED` | `CHANNEL_004` | Suspended | Sent |
| `ACTION_NEEDED` | `CHANNEL_005` | Setup failed | Sent |
| `PENDING_REVIEW` | `CHANNEL_009` | In review | The registry |
| `ACTIVE` | none | Live | Nobody |
| `INACTIVE` | `CHANNEL_008` | No sender | Sent |

The moves the docs list, which `isDocumentedMove` checks:

| From | To |
| --- | --- |
| `PROVISIONING` | `PENDING_REVIEW`, `ACTION_NEEDED`, `ACTIVE` |
| `PENDING_REVIEW` | `ACTIVE`, `ACTION_NEEDED`, `PROVISIONING` |
| `ACTION_NEEDED` | `PENDING_REVIEW`, `PROVISIONING` |
| `ACTIVE` | `INACTIVE`, `ACTIVE` |
| `INACTIVE` | `PROVISIONING` |

Each campaign has its own status. `PENDING_REVIEW` moves to `ACTIVE`, `ACTION_NEEDED` or `DECLINED`. `ACTION_NEEDED` and `DECLINED` move back to `PENDING_REVIEW`, and `ACTIVE` moves to `INACTIVE`. The market's status follows its campaigns.

## Where each Sent endpoint is called

| Method | Path | Function | File |
| --- | --- | --- | --- |
| GET | `/v3/me` | `me` | `src/sent-client.ts` |
| GET | `/v3/channels` | `getChannels`, used by `buildBoard` | `src/sent-client.ts`, `src/board.ts` |
| GET | `/v3/channels/sms/{country}/compliance` | `getComplianceCatalog` | `src/sent-client.ts`, `src/api.ts` |
| GET | `/v3/channels/sms/{country}/{type}` | `getMarket`, used by `readMarketRow`, `watchMarket` and `waitForStatus` | `src/sent-client.ts`, `src/board.ts`, `src/poll.ts` |
| GET | `/v3/channels/sms/US/TEN_DLC/campaigns` | `listCampaigns` | `src/sent-client.ts` |
| GET | `/v3/sender-profiles` | `listSenderProfiles`, used by `buildBoard` | `src/sent-client.ts`, `src/board.ts` |
| GET | `/v3/sender-profiles/{id}` | `getSenderProfile` | `src/sent-client.ts` |
| POST | `/v3/channels/sms` | `openMarket`, used by `registerTenDlc` | `src/sent-client.ts`, `src/onboard.ts` |
| POST | `/v3/channels/sms/US/TEN_DLC/campaigns` | `addCampaign`, used by `addCampaignToMarket` | `src/sent-client.ts`, `src/onboard.ts` |
| PATCH | `/v3/channels/sms/US/TEN_DLC/campaigns/{campaignId}` | `patchCampaign`, used by `fixCampaign` | `src/sent-client.ts`, `src/onboard.ts` |
| PATCH | `/v3/channels/sms/US/TEN_DLC` | `patchBrand` | `src/sent-client.ts` |
| POST | `/v3/sender-profiles` | `createSenderProfile` | `src/sent-client.ts` |
| POST | `/v3/webhooks` | `setup:webhook` | `scripts/setup.ts` |

The five writes of the library client (`openMarket`, `addCampaign`, `patchCampaign`, `patchBrand` and `createSenderProfile`) are sent only by a client made with `allowWrites: true`. Every one carries `sandbox: true` unless the client is made with `sandbox: false`, and an `Idempotency-Key`. A call for a sender profile carries an `x-profile-id` header.

## Related

- [How do I register a 10DLC brand?](how-do-i-register-a-10dlc-brand.md)
- [How do I follow 10DLC status changes with webhooks or polling?](how-do-i-follow-10dlc-status-changes-with-webhooks-or-polling.md)
- [Security](security.md)
- [Going live](going-live.md)
