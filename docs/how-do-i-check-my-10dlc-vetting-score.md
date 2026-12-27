# How do I check my 10DLC vetting score?

Read `compliance.brand.vetting` from `GET /v3/channels/sms/US/TEN_DLC`. It holds the brand's vetting at The Campaign Registry: a `score` from 0 to 100, the figure US carriers set 10DLC throughput by, and a `status`.

The vetting is read only. Sent holds it after the brand is registered, and you cannot send it.

## 1. Read it

```ts
import { createRegistrationApi, explainVetting } from './src/index';

const api = createRegistrationApi({ apiKey: process.env.SENT_DM_API_KEY ?? '', baseUrl: process.env.SENT_BASE_URL });
const market = await api.getMarket('US', 'TEN_DLC', process.env.PROFILE_ID);
const vetting = market?.compliance?.brand?.vetting;
console.log(vetting ?? 'no vetting yet');
console.log(explainVetting(vetting));
```

`getMarket` returns `null` when the account holds no US `TEN_DLC` market. Pass a sender profile id as the third argument to read a profile's market with the `x-profile-id` header.

The same object also arrives in `payload.compliance.brand.vetting` of a `channel` webhook, in `GET /v3/channels`, and under `compliance.brand` of a sender profile read.

## 2. Read the fields

| Field | What the docs say |
| --- | --- |
| `score` | 0 to 100. It is `null` for a vet that has none yet. |
| `status` | `PENDING`, `UNSCORE`, `ACTIVE`, `FAILED` or `EXPIRED`. |
| `vetted_at` | The time of the vet. |
| `expires_at` | The time the vet expires. |

Carriers read the score of an `ACTIVE` vet only. A score next to any other status does not count for carriers, so check `status` before you quote the number to anyone. `explainVetting` says so in its sentence for each status.

## 3. Know which of three answers you have

The value you read is one of three things, and they mean different things:

1. A missing `vetting` key. The `channel` webhook docs say it is omitted until the brand is registered, so there is nothing to vet yet. `explainVetting(undefined)` says so.
2. `vetting: null`. The brand is registered and Sent holds no vetting record for it. `explainVetting(null)` says so.
3. An object. It is a vet: read `status` and `score` together.

## 4. A profile on the organization's brand

A profile that inherits the organization's brand (`compliance.brand.inherit` is `true`) reads the organization's vetting. Every profile on that brand shows the same score. A profile with its own brand has its own vet.

`buildBoard` reads every profile and market and carries the vetting on each row, so you can see them side by side:

```ts
import { buildBoard, createRegistrationApi } from './src/index';

const api = createRegistrationApi({ apiKey: process.env.SENT_DM_API_KEY ?? '', baseUrl: process.env.SENT_BASE_URL });
const board = await buildBoard(api, { maxProfiles: 25 });
for (const row of board.rows) {
  if (row.brand) console.log(row.owner, row.brand.inherit ? 'inherited' : 'own', row.brand.vetting?.status ?? 'none', row.brand.vettingHeadline);
}
```

The client is read only, so this is safe against a real key. `npm run board` prints the same board (see [Going live](going-live.md)).

## 5. What you can change

The Sent docs describe `vetting` as read only and name no call that changes it. The brand fields are corrected with `PATCH /v3/channels/sms/US/TEN_DLC` when Sent asks for a correction. Questions about a score go to support at support@sent.dm.

## Related

- [How do I register a 10DLC brand?](how-do-i-register-a-10dlc-brand.md)
- [How do I register 10DLC campaigns for each customer of a platform?](how-do-i-register-10dlc-campaigns-for-each-customer-of-a-platform.md)
- [How do I follow 10DLC status changes with webhooks or polling?](how-do-i-follow-10dlc-status-changes-with-webhooks-or-polling.md)
- [Get one SMS market](https://docs.sent.dm/reference/api/channels/SentDmServicesEndpointsCustomerAPIv3ChannelsMarketGetSmsMarketEndpoint), which defines `compliance.brand.vetting`
- [Get a sender profile](https://docs.sent.dm/reference/api/sender/SentDmServicesEndpointsCustomerAPIv3SenderProfilesGetSenderProfileEndpoint)
- [Events Reference](https://docs.sent.dm/start/webhooks/event-types), for the `channel` payload
- [What is 10DLC?](https://docs.sent.dm/start/concepts/10dlc), for the trust score the registry assigns to a brand
