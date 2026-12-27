# Why is my 10DLC campaign in ACTION_NEEDED?

Something in the registration is outstanding or was sent back, and nothing moves until you act. Read `reason_code` of the market to see which case it is, then read the campaigns to see which one is held up.

Two different things carry the name. The market has a `status` of `ACTION_NEEDED` with a `reason_code`, and each campaign of the market has its own `status`, which can also be `ACTION_NEEDED`.

## 1. Read the reason code, not the sentence

`reason` is a sentence for a person and its wording may improve, so do not parse it. Branch on `reason_code`.

| `reason_code` | Meaning | Who moves next |
| --- | --- | --- |
| `CHANNEL_001` | Information or documents are outstanding or were rejected. `reason` names them, up to three and then a count. | You |
| `CHANNEL_002` | The registration came back from review and must be corrected. Sent emails what to correct. | You |
| `CHANNEL_003` | The registration was rejected. This includes a US `TEN_DLC` market whose campaigns were all declined by the carriers. | You, and support for a declined campaign |
| `CHANNEL_004` | The channel was suspended and cannot send. | Support |
| `CHANNEL_005` | Setting the channel up failed. | Support, to retry |

A list read such as `GET /v3/channels` does not check a market's requirements, and its `reason` says so. Read the market on its own path, `GET /v3/channels/sms/US/TEN_DLC`, to get the checked reason.

```ts
import { createRegistrationApi, explainMarket } from './src/index';

const api = createRegistrationApi({ apiKey: process.env.SENT_DM_API_KEY ?? '', baseUrl: process.env.SENT_BASE_URL });
const market = await api.getMarket('US', 'TEN_DLC', process.env.PROFILE_ID);
const why = explainMarket(market);
console.log(market?.status, market?.reason_code, why.headline);
console.log(why.steps);
for (const campaign of market?.compliance?.campaigns ?? []) console.log(campaign.id, campaign.status);
```

`explainMarket` turns the code into who holds the registration, what it means and the next steps, each taken from the Sent docs.

## 2. Find the campaign that needs the fix

The market's status follows its campaigns. If every campaign is declined and none is approved or under review, the market reads `ACTION_NEEDED` with `CHANNEL_003`. If one is still under review, the market reads `PENDING_REVIEW`. Look at `compliance.campaigns[].status`:

| Campaign `status` | What to do |
| --- | --- |
| `ACTION_NEEDED` | Send the corrected fields to `PATCH /v3/channels/sms/US/TEN_DLC/campaigns/{campaignId}`. The correction sends it back for review. |
| `DECLINED` | The carriers declined it. Sent emails the details. Contact support to have it refiled after the correction. |
| `PENDING_REVIEW` | Wait. A campaign changes until it is filed with The Campaign Registry. |
| `INACTIVE` | Out of service. Add a new campaign. |

The rejection codes 805, 806 and 851 name a category of problem and not the exact thing to change, so read the email from Sent for the details.

## 3. Plan the fix, then send it

`planCampaignFix` shows what would be sent and what is wrong with it, without sending. `fixCampaign` sends only the fields that changed, because a field you leave out keeps its value.

```ts
import { createRegistrationApi, fixCampaign, planCampaignFix } from './src/index';

const api = createRegistrationApi({
  apiKey: process.env.SENT_DM_API_KEY ?? '',
  baseUrl: process.env.SENT_BASE_URL,
  allowWrites: true,
  sandbox: process.env.SENT_SANDBOX !== 'false',
});
const profileId = process.env.PROFILE_ID;
const market = await api.getMarket('US', 'TEN_DLC', profileId);
const campaign = market?.compliance?.campaigns?.find((entry) => entry.status === 'ACTION_NEEDED');
if (!campaign?.id) throw new Error('No campaign is waiting for a correction.');

const edited = { message_flow: `${campaign.message_flow ?? ''} The box is unchecked by default. Consent is not a condition of purchase.` };
const plan = planCampaignFix(campaign, edited, { brandName: market?.compliance?.brand?.business_name });
console.log(plan.changes, plan.issues.map((issue) => `${issue.severity} ${issue.code}`));

const done = await fixCampaign(api, campaign, { campaignId: campaign.id, profileId, edited, idempotencyKey: `fix-${crypto.randomUUID()}` });
console.log(done.market.status);
```

`fixCampaign` throws `ValidationFailed` when the plan has errors or nothing changed, and `WritesDisabledError` when the client is read only.

## 4. Keep the volume in its tier

A filed campaign cannot move between low volume (below 2,000 messages a day) and standard volume (2,000 or more). Sent answers `409` with `CONFLICT_017`. `planCampaignFix` reports a tier change as the error `tier_locked` for a campaign Sent sent back, and as a warning for one still in review. To register at the other tier, add a new campaign with `addCampaign`.

Other answers to a change, from the Sent docs:

| Status | Code | When |
| --- | --- | --- |
| `409` | `RESOURCE_007` | The campaign is filed and no correction was asked for, or it is your organization's campaign. |
| `409` | `CONFLICT_020` | The campaign is out of service, so it cannot be changed or given numbers. |
| `404` | `RESOURCE_010` | The `campaignId` is not one of the market's campaigns. |

## Related

- [How do I add a 10DLC campaign?](how-do-i-add-a-10dlc-campaign.md)
- [What do carriers require for 10DLC opt in and help messages?](what-do-carriers-require-for-10dlc-opt-in-and-help-messages.md)
- [How do I follow 10DLC status changes with webhooks or polling?](how-do-i-follow-10dlc-status-changes-with-webhooks-or-polling.md)
- [Managing channels](https://docs.sent.dm/start/guides/managing-channels), for the status and reason code tables
- [Error Catalog](https://docs.sent.dm/reference/api/error-catalog), for the channel status reasons and `CONFLICT_017`
- [What is 10DLC?](https://docs.sent.dm/start/concepts/10dlc), for the rejection codes
- [Register 10DLC Campaigns via the API](https://docs.sent.dm/start/advanced/10dlc-campaigns-api)
