# How do I register 10DLC campaigns for each customer of a platform?

Give each customer a sender profile and register 10DLC once for each business, scoping every request with the `x-profile-id` header of an organization key. Clients cannot be bundled under one campaign, because The Campaign Registry ties each campaign to the business responsible for the messages.

Run the snippets from the root of this repository. They need an organization API key with the `admin` role to create profiles, and a developer key is enough to read.

## 1. Create a profile for each customer

A sender profile needs a `name` and a `short_name` of 3 to 11 letters, numbers and spaces with at least one letter. A profile created without `compliance` inherits nothing: it has no brand and no campaign until you register or inherit them.

```ts
import { createRegistrationApi } from './src/index';

const api = createRegistrationApi({
  apiKey: process.env.SENT_DM_API_KEY ?? '',
  baseUrl: process.env.SENT_BASE_URL,
  allowWrites: true,
  sandbox: process.env.SENT_SANDBOX !== 'false',
});
const profile = await api.createSenderProfile({ name: 'Maple Street Dental', shortName: 'MAPLEDENT', idempotencyKey: 'create-profile-maple-street-dental' });
console.log(profile.id);
```

Save the live `data.id`. With `sandbox: true` the call returns a sample id that does not exist: discard it.

## 2. Choose dedicated or inherited

Each capability is dedicated to the profile, inherited from the organization, or absent. Inheriting is opt in.

| `compliance` of the request | Result |
| --- | --- |
| `brand` with its fields, `campaign` with its fields | The profile registers its own brand and campaign. |
| `brand: { inherit: true }`, campaign with its fields | The profile runs on the organization's brand and files its own campaign. |
| `brand: { inherit: true }`, `campaign: { inherit: true }` | The profile uses the organization's brand and campaign. |
| `campaign: { inherit: true }` with a brand of the profile's own | `400`. A campaign is filed against a brand, so inherit both, own both, or inherit the brand and own the campaign. |

The organization must already hold what the profile inherits. Inheriting a campaign still in review is allowed, and the profile gets its number when the campaign is approved. A number cannot be inherited, so a profile that inherits both still needs its own `TEN_DLC` number to send to the US.

```ts
import { createRegistrationApi, INHERIT_BODY } from './src/index';

const api = createRegistrationApi({
  apiKey: process.env.SENT_DM_API_KEY ?? '',
  baseUrl: process.env.SENT_BASE_URL,
  allowWrites: true,
  sandbox: process.env.SENT_SANDBOX !== 'false',
});
const profileId = process.env.PROFILE_ID;
if (!profileId) throw new Error('Set PROFILE_ID to a sender profile id.');
const market = await api.openMarket({ country: INHERIT_BODY.country, numberType: INHERIT_BODY.number_type, compliance: INHERIT_BODY.compliance, profileId, idempotencyKey: `inherit-${profileId}` });
console.log(market.status);
```

## 3. Register a dedicated brand and campaign for one customer

Collect each customer's details in your own product, then call `registerTenDlc` with the profile id. Derive each idempotency key from the customer and the operation, so a retry of one write reuses its key and two different writes never share one.

```ts
import { createRegistrationApi, registerTenDlc, sampleDraft } from './src/index';

const api = createRegistrationApi({
  apiKey: process.env.SENT_DM_API_KEY ?? '',
  baseUrl: process.env.SENT_BASE_URL,
  allowWrites: true,
  sandbox: process.env.SENT_SANDBOX !== 'false',
});
const customers = [{ profileId: process.env.PROFILE_ID ?? '', ...sampleDraft() }];
const kept: { profileId: string; country: string; numberType: string; status: string | null | undefined }[] = [];
for (const customer of customers) {
  const { market } = await registerTenDlc(api, {
    brand: customer.brand,
    campaign: customer.campaign,
    profileId: customer.profileId,
    idempotencyKey: `register-${customer.profileId}-us-ten-dlc`,
  });
  kept.push({ profileId: customer.profileId, country: 'US', numberType: 'TEN_DLC', status: market.status });
}
console.log(kept);
```

Keep the profile id next to the market and the campaign ids you read back. The campaign ids come from `compliance.campaigns` of `GET /v3/channels/sms/US/TEN_DLC` with the same `x-profile-id`. A later `addCampaign`, `fixCampaign` or read needs the profile id and the campaign id together. `registerTenDlc` validates first and throws `ValidationFailed` before any request leaves the process.

## 4. See every customer at once

`GET /v3/sender-profiles` lists the profiles, newest first, with `page` and `page_size` (1 to 100). `buildBoard` pages through them, reads each market, and sorts what waits on you first.

```ts
import { buildBoard, createRegistrationApi } from './src/index';

const api = createRegistrationApi({ apiKey: process.env.SENT_DM_API_KEY ?? '', baseUrl: process.env.SENT_BASE_URL });
const board = await buildBoard(api, { maxProfiles: 100 });
console.log(`${board.profilesRead} of ${board.profilesTotal} profiles read`);
for (const row of board.rows) console.log(row.owner, row.country, row.status, row.reasonCode, row.attention ? 'needs you' : '');
```

Status lives on the market, never on the profile or the brand. A profile live in one country and mid registration in another has two rows. The client here is read only.

## 5. Follow every customer with one webhook

Set `is_inheritable: true` on your organization's webhook and it also receives each profile's events. `payload.account_id` names the profile, so map it to your customer. Deduplicate on `webhook-id`, or on a hash of the body for a version 1 webhook. [How do I follow 10DLC status changes with webhooks or polling?](how-do-i-follow-10dlc-status-changes-with-webhooks-or-polling.md) covers it.

## Related

- [How do I register a 10DLC brand?](how-do-i-register-a-10dlc-brand.md)
- [How do I add a 10DLC campaign?](how-do-i-add-a-10dlc-campaign.md)
- [How do I check my 10DLC vetting score?](how-do-i-check-my-10dlc-vetting-score.md)
- [Create and activate Sender Profiles via the API](https://docs.sent.dm/start/advanced/sender-profiles-api)
- [Register 10DLC Campaigns via the API](https://docs.sent.dm/start/advanced/10dlc-campaigns-api), for bulk registration for agencies and resellers
- [Multi-tenant architectures](https://docs.sent.dm/start/advanced/multi-tenant-architectures)
- [10DLC Registration Guide](https://docs.sent.dm/start/advanced/10dlc-registration), for agencies and resellers
- [List sender profiles](https://docs.sent.dm/reference/api/sender/SentDmServicesEndpointsCustomerAPIv3SenderProfilesGetSenderProfilesEndpoint)
