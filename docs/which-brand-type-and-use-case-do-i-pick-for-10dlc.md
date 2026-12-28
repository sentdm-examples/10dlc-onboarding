# Which brand type and use case do I pick for 10DLC?

Pick the brand type that describes your legal entity, and the use cases that describe the messages you will really send. The compliance catalog of Sent lists the allowed values and this console checks your choice against it before anything is sent, but it cannot tell you which one is true for your business.

## Brand type

`entity_type` is required, with one of these values: `PRIVATE_PROFIT`, `PUBLIC_PROFIT`, `NON_PROFIT`, `SOLE_PROPRIETOR` or `GOVERNMENT`. It sits next to the legal business name and the tax ID, and the legal name must match the name tied to the tax ID. See [How do I register a 10DLC brand?](how-do-i-register-a-10dlc-brand.md).

## Use cases

A campaign names one to five use cases, and each use case needs at least one sample message. The values are `MARKETING`, `ACCOUNT_NOTIFICATION`, `CUSTOMER_CARE`, `FRAUD_ALERT`, `2FA`, `DELIVERY_NOTIFICATION`, `SECURITY_ALERT`, `M2M`, `HIGHER_EDUCATION`, `POLLING_VOTING` and `PUBLIC_SERVICE_ANNOUNCEMENT`.

- `M2M` must be the only use case and needs the standard tier.
- `MIXED` and `LOW_VOLUME` cannot be chosen, because Sent derives them from the use cases and the volume you supply.
- A campaign with one use case needs at least two sample messages, and a campaign holds five at most.

## Check your choice

```ts
import { sampleDraft, validateCampaign } from './src/index';

const { brand, campaign } = sampleDraft();
const result = validateCampaign({ ...campaign, use_cases: [{ use_case: 'M2M', sample_messages: [] }] }, undefined, { brandName: brand.business_name });
for (const issue of result.issues) console.log(issue.severity, issue.path, issue.message);
```

This prints that the use case has no sample message and that `M2M` is available only as the sole use case of a standard campaign, which starts at 2,000 messages a day. The wizard shows the same checks beside each field. [What do carriers require for 10DLC opt in and help messages?](what-do-carriers-require-for-10dlc-opt-in-and-help-messages.md) lists what the opt in form and the autoresponses must hold. For how to choose between use cases, Sent's [10DLC Registration Guide](https://docs.sent.dm/start/advanced/10dlc-registration) is the source.
