# How do I add a 10DLC campaign?

To add a second campaign to an existing 10DLC brand, send the campaign fields at the top level of `POST /v3/channels/sms/US/TEN_DLC/campaigns` once the market exists and its brand has been submitted for review. To register the brand and the first campaign together, put both under `compliance` in `POST /v3/channels/sms`.

Run the snippets from the root of this repository. A market can hold several campaigns, so adding one never replaces another.

## 1. Fill in the campaign

The campaign describes the messages, not the business. `validateCampaign` checks a draft against the catalog and against the registration guide.

| Field | Rule |
| --- | --- |
| `description` | At least 40 characters: who sends, what they send and why. |
| `message_flow` | The consent narrative in prose, 40 to 4096 characters. |
| `use_cases` | One to five entries. Each has a `use_case` and `sample_messages`. |
| `sample_messages` | At least one for each use case, 20 to 1024 characters each, five at most across the campaign. A standard campaign with one use case needs two. |
| `opt_in_message`, `opt_out_message`, `help_message` | The three autoresponses, 20 to 1024 characters each. |
| `opt_in_keywords`, `opt_out_keywords`, `help_keywords` | Comma separated strings such as `START,YES`. |
| `privacy_policy_link`, `terms_and_conditions_link` | Full `https://` addresses. |
| `volume` | Messages per day, a positive whole number sent as a string, such as `"1000"`. |

The use case values are `MARKETING`, `ACCOUNT_NOTIFICATION`, `CUSTOMER_CARE`, `FRAUD_ALERT`, `2FA`, `DELIVERY_NOTIFICATION`, `SECURITY_ALERT`, `M2M`, `HIGHER_EDUCATION`, `POLLING_VOTING` and `PUBLIC_SERVICE_ANNOUNCEMENT`. `M2M` must be the only use case and needs the standard tier. The API rejects `MIXED` and `LOW_VOLUME`, because Sent derives them from the volume and the use cases you supply.

A campaign qualifies for low volume below 2,000 messages a day. At 2,000 or more it registers at the standard tier. Submission to The Campaign Registry locks the tier, so check the estimate first. `campaignTier` tells you which side a draft is on.

```ts
import { campaignTier, sampleDraft, validateCampaign } from './src/index';

const { brand, campaign } = sampleDraft();
const result = validateCampaign(campaign, undefined, { brandName: brand.business_name });
console.log(campaignTier(campaign), result.ok, result.warnings.map((warning) => warning.code));
```

## 2. Register the brand and the first campaign

`registerTenDlc` validates both, throws `ValidationFailed` with every issue when Sent would refuse the request, and otherwise calls `POST /v3/channels/sms`.

```ts
import { createRegistrationApi, registerTenDlc, sampleDraft } from './src/index';

const api = createRegistrationApi({
  apiKey: process.env.SENT_DM_API_KEY ?? '',
  baseUrl: process.env.SENT_BASE_URL,
  allowWrites: true,
  sandbox: process.env.SENT_SANDBOX !== 'false',
});
const { brand, campaign } = sampleDraft();
const { market, issues } = await registerTenDlc(api, {
  brand,
  campaign,
  profileId: process.env.PROFILE_ID,
  idempotencyKey: `register-${crypto.randomUUID()}`,
});
console.log(market.status, issues.filter((issue) => issue.severity === 'warning').length);
```

## 3. Add another campaign to a market you hold

`addCampaign` is `POST /v3/channels/sms/US/TEN_DLC/campaigns`. The body has the campaign fields and no `brand`, because the campaign files under the brand of the market.

```ts
import { createRegistrationApi, normalizeCampaign, sampleDraft, validateCampaign } from './src/index';

const api = createRegistrationApi({
  apiKey: process.env.SENT_DM_API_KEY ?? '',
  baseUrl: process.env.SENT_BASE_URL,
  allowWrites: true,
  sandbox: process.env.SENT_SANDBOX !== 'false',
});
const { campaign } = sampleDraft();
if (!validateCampaign(campaign).ok) throw new Error('The campaign has errors.');

const options = { profileId: process.env.PROFILE_ID, idempotencyKey: `campaign-${crypto.randomUUID()}` };
const market = await api.addCampaign(normalizeCampaign(campaign), options);
console.log(market.compliance?.campaigns?.map((entry) => `${entry.id} ${entry.status}`));
```

Things the Sent docs say about this call:

1. The response is the market with `202`. Read the new campaign's `id` from `compliance.campaigns`, and keep it: you need it to change the campaign or give it numbers.
2. Each accepted creation adds a campaign, charged on submission. If the outcome is unclear, read the market first. Retry with the same `Idempotency-Key` and the same body.
3. The campaign you already have is not touched, and neither are its numbers. The new one appears beside it.
4. It comes without numbers, and the call does not file it with The Campaign Registry: it goes for review first.
5. A market whose brand has no registration yet, or has not been submitted for review, answers `400`.

With `sandbox: true` the call is simulated and the market comes back unchanged. `api.listCampaigns()` is `GET /v3/channels/sms/US/TEN_DLC/campaigns` and lists every campaign of the market with its `id` and `status`.

## 4. Watch the status

Each campaign has its own `status`: `ACTIVE`, `PENDING_REVIEW`, `ACTION_NEEDED`, `DECLINED` or `INACTIVE`. The market's status follows its campaigns. [Why is my 10DLC campaign in ACTION_NEEDED?](why-is-my-10dlc-campaign-in-action-needed.md) covers the fixes, and [How do I follow 10DLC status changes with webhooks or polling?](how-do-i-follow-10dlc-status-changes-with-webhooks-or-polling.md) covers the waiting.

## Related

- [How do I register a 10DLC brand?](how-do-i-register-a-10dlc-brand.md)
- [Why is my 10DLC campaign in ACTION_NEEDED?](why-is-my-10dlc-campaign-in-action-needed.md)
- [What do carriers require for 10DLC opt in and help messages?](what-do-carriers-require-for-10dlc-opt-in-and-help-messages.md)
- [Register 10DLC Campaigns via the API](https://docs.sent.dm/start/advanced/10dlc-campaigns-api)
- [Managing channels](https://docs.sent.dm/start/guides/managing-channels), for the campaign example and the `campaigns` list
- [10DLC Registration Guide](https://docs.sent.dm/start/advanced/10dlc-registration), for how to choose use cases
