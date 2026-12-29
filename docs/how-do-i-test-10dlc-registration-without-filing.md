# How do I test 10DLC registration without filing?

Run the offline mock of Sent in this repository: it answers the 10DLC endpoints, scripts each lifecycle, and files nothing. Against Sent itself, add `"sandbox": true` to a write and Sent validates it and applies nothing.

Never test a registration against a real account with `sandbox` off. A live request starts a real registration that Sent submits to The Campaign Registry, and the current market API has no campaign DELETE.

## 1. Start the mock

```bash
npm run mock:sent
```

It listens on `http://127.0.0.1:4710` (set `MOCK_PORT` to change it) and prints the key to use, `mock_key_for_offline_demo_only`. Point the library or the console at it:

```bash
SENT_BASE_URL=http://127.0.0.1:4710 SENT_DM_API_KEY=mock_key_for_offline_demo_only npm run dev
```

`npm run demo` starts the mock and the console together against it. A `SENT_BASE_URL` on a loopback address is what puts the console in demo mode, and only then may it write.

## 2. Pick a scripted lifecycle

Each registration follows one script and moves one step each time you advance it. The mock never moves on its own unless `MOCK_TICK_MS` is set.

| Script | Steps |
| --- | --- |
| `approved` | Filed and in review, then approved with a number being acquired, then live. |
| `action-needed` | Filed and in review, then sent back for correction with `CHANNEL_002`. After a correction it goes back to review, and it is approved if the consent narrative changed. Otherwise it is sent back again. |
| `declined` | Filed and in review, then declined by the carriers with `CHANNEL_003`. The script ends there. |

The control routes live under `/__mock` and are not part of Sent's API:

```bash
curl -s http://127.0.0.1:4710/__mock/state
curl -s -X POST http://127.0.0.1:4710/__mock/scenario -H 'content-type: application/json' -d '{"scenario":"declined"}'
curl -s -X POST http://127.0.0.1:4710/__mock/advance -H 'content-type: application/json' -d '{}'
curl -s -X POST http://127.0.0.1:4710/__mock/reset
```

`scenario` picks the script for the next registration of one owner, `advance` moves one registration one step, and `reset` returns to the seeded state. Add a `profileId` to act on a sender profile. `GET /__mock/state` lists the seeded profiles, the scripts and the log of requests. `POST /__mock/webhook` with `{ "url": "...", "secret": "..." }` makes the mock post signed `channel` events to a receiver, as `MOCK_WEBHOOK_URL` and `MOCK_WEBHOOK_SECRET` do at start.

## 3. Drive a whole registration from code

`startMock` runs the mock inside your script, so a test needs no second terminal.

```ts
import { startMock, MOCK_API_KEY } from './scripts/mock-sent';
import { createRegistrationApi, registerTenDlc, sampleDraft } from './src/index';

const mock = await startMock();
const api = createRegistrationApi({ apiKey: MOCK_API_KEY, baseUrl: mock.url, allowWrites: true, sandbox: false });

const profile = await api.createSenderProfile({ name: 'Northwind Test', shortName: 'NWTEST', idempotencyKey: 'create-northwind-test' });
const { brand, campaign } = sampleDraft();
await registerTenDlc(api, { brand, campaign, profileId: profile.id, idempotencyKey: 'register-northwind-test' });

for (let step = 0; step < 4; step++) {
  const market = await api.getMarket('US', 'TEN_DLC', profile.id);
  console.log(market?.status, market?.reason_code);
  await mock.advance(profile.id);
}
await mock.close();
```

The statuses and reason codes are the ones of the Sent docs. The wording of `reason` is the mock's, because the docs say Sent's own sentences may change.

## 4. Use `sandbox: true` against Sent

The Sent docs say that a write with `"sandbox": true` authenticates and validates the request as usual, skips the mutation, and returns a simulated response. `POST /v3/channels/sms` answers `202` with a simulated or stored market, and no number is claimed and no compliance data is written. `POST /v3/channels/sms/US/TEN_DLC/campaigns` answers `202` with the stored market and creates no campaign, and `PATCH` on a campaign answers `200` and updates nothing. The campaign calls check the stored market and campaign requirements. Identifiers in a simulated response do not refer to stored resources. A header cannot turn sandbox on, and the value must be the boolean `true`.

`createRegistrationApi` adds `sandbox: true` to every write unless you pass `sandbox: false`, and the `SENT_SANDBOX` setting, which defaults to `true`, is the matching choice for code that reads it. `curlOf` prints a registration as a curl command with `sandbox` set, so you can read the request before anything sends it:

```ts
import { buildOpenMarketBody, curlOf, previewRequest, sampleDraft } from './src/index';

const { brand, campaign } = sampleDraft();
const body = buildOpenMarketBody({ brand, campaign }) as unknown as Record<string, unknown>;
console.log(curlOf(previewRequest({ method: 'POST', path: '/v3/channels/sms', body, idempotencyKey: 'preview-1' })));
```

## 5. The read only guard

A client made without `allowWrites: true` is read only. Its write methods throw `WritesDisabledError` before any request leaves the process. The console builds its client this way and allows writes only in demo mode, so a real key never changes a brand or a campaign from here: it reads the board and nothing else. Setting `CONSOLE_READ_ONLY=true` makes the demo read only as well.

To see what Sent says about the wizard's request on a real account, set `CONSOLE_SANDBOX_WRITES=true` next to the key. The console then sends each write with `sandbox: true`, shows the answer on the result page, and treats an answer without `X-Sandbox: true` as an error. Sent refuses a bad value with the same `VALIDATION_001` as a live request and names the field, so the page lists what to fix. Nothing is filed.

```ts
import { createRegistrationApi, WritesDisabledError } from './src/index';

const api = createRegistrationApi({ apiKey: process.env.SENT_DM_API_KEY ?? '', baseUrl: process.env.SENT_BASE_URL });
try {
  await api.addCampaign({}, { idempotencyKey: 'guard-check' });
} catch (error) {
  console.log(error instanceof WritesDisabledError ? error.message : error);
}
```

## Related

- [How do I register a 10DLC brand?](how-do-i-register-a-10dlc-brand.md)
- [How do I add a 10DLC campaign?](how-do-i-add-a-10dlc-campaign.md)
- [Going live](going-live.md), for the move from the mock to a real key
- [Security](security.md), for the write guard
- [Sandbox Mode](https://docs.sent.dm/reference/api/test-mode), which lists the supported endpoints
- [Register 10DLC Campaigns via the API](https://docs.sent.dm/start/advanced/10dlc-campaigns-api)
- [Compliance and 10DLC issues](https://docs.sent.dm/troubleshooting/compliance), for why a US send fails before approval
