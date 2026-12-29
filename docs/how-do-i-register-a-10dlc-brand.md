# How do I register a 10DLC brand?

To register a 10DLC brand and then a campaign through the API, open the US `TEN_DLC` market with `POST /v3/channels/sms` and put the business identity in `compliance.brand`. Sent reviews it, submits it to The Campaign Registry (TCR) for you, and reports the registry's vetting of the brand as a read only record.

Run the snippets from the root of this repository. They use the library in `src/` and the offline mock of Sent described in [How do I test 10DLC registration without filing?](how-do-i-test-10dlc-registration-without-filing.md).

## 1. Read what the market asks for

The compliance catalog describes the market, not your account, so it answers before anything is registered. `tenDlcSpec` picks the `brand` and `campaign` members out of the `TEN_DLC` entry.

```ts
import { createRegistrationApi, describeRules, sampleDraft, tenDlcSpec, validateBrand } from './src/index';

const api = createRegistrationApi({ apiKey: process.env.SENT_DM_API_KEY ?? '', baseUrl: process.env.SENT_BASE_URL });
const spec = tenDlcSpec(await api.getComplianceCatalog('US'));
if (!spec) throw new Error('The catalog lists no TEN_DLC entry for the US.');
for (const field of spec.brand) console.log(field.key, describeRules(field));

const { brand } = sampleDraft();
const result = validateBrand(brand, spec);
for (const issue of result.issues) console.log(issue.severity, issue.path, issue.message);
console.log(result.ok ? 'Sent would accept this brand.' : 'Fix the errors first.');
```

This client has no `allowWrites`, so it can only read. The bundled catalog in `src/catalog-fixtures.ts` asks for these brand fields:

| Field | Rule |
| --- | --- |
| `legal_name` | Required, at most 100 characters. |
| `business_name` | Required, 3 to 100 characters. |
| `tax_id`, `tax_id_type` | Required. For a US business the type is `us_ein`. |
| `ein_issuing_country` | Optional. |
| `entity_type` | Required: `PRIVATE_PROFIT`, `PUBLIC_PROFIT`, `NON_PROFIT`, `SOLE_PROPRIETOR` or `GOVERNMENT`. |
| `street`, `city`, `state`, `postal_code`, `country` | Required, the registered address of the business. |
| `website` | Required, a full `http://` or `https://` address, at most 100 characters. |
| `contact_name`, `contact_email`, `contact_phone` | Required. The phone number is in E.164. |

The live catalog is the authority: `getComplianceCatalog` reads it, and `validateBrand` takes whatever it returns.

Sent applies four more rules to a US registration that neither the catalog nor the docs list. They came from the validation answers of `POST /v3/channels/sms` sent with `sandbox: true`, and `validateBrand` and `validateCampaign` check them too:

- `state` is the two letter code, such as `NY`. A state written out, such as `New York`, is refused with `VALIDATION_001`.
- `postal_code` is five digits. A ZIP+4 code is refused.
- `country` and `ein_issuing_country` are matched to a country: a two letter code or a name Sent knows. The library warns about a name it cannot place, because Sent knows more names than the runtime does.
- `volume` is a whole number that fits a 32 bit integer, so at most 2,147,483,647.

## 2. Choose the brand name with care

The registration guide says the brand name should not be the official legal name. It is how customers know you: the name on your website and receipts, and the name that appears in your messages. The legal name has its own field, and it must match the name tied to the tax ID. `validateBrand` warns with `brand_name_is_legal_name` when the two are the same text with a company suffix.

## 3. Send the brand

`openMarket` is `POST /v3/channels/sms` with `country` `US` and `number_type` `TEN_DLC`. A brand with no campaign is allowed, and the market then reads `ACTION_NEEDED` until you add a campaign.

```ts
import { createRegistrationApi, normalizeBrand, sampleDraft, validateBrand } from './src/index';

const api = createRegistrationApi({
  apiKey: process.env.SENT_DM_API_KEY ?? '',
  baseUrl: process.env.SENT_BASE_URL,
  allowWrites: true,
  sandbox: process.env.SENT_SANDBOX !== 'false',
});
const { brand } = sampleDraft();
if (!validateBrand(brand).ok) throw new Error('The brand has errors.');

const market = await api.openMarket({
  country: 'US',
  numberType: 'TEN_DLC',
  compliance: { brand: normalizeBrand(brand) },
  profileId: process.env.PROFILE_ID,
  idempotencyKey: `brand-${crypto.randomUUID()}`,
});
console.log(market.status, market.reason_code);
```

Three details of the request come from the Sent docs:

1. With `sandbox: true` on a write, Sent authenticates and validates the request and returns a simulated `202`. Nothing is created. This snippet sends it unless `SENT_SANDBOX` is `false`.
2. For a sender profile, send the organization key with the `x-profile-id` header. The snippet does it when `PROFILE_ID` is set.
3. Use a fresh `Idempotency-Key` for each new registration, and reuse the same key and body to retry one whose answer was lost.

To register the brand and the first campaign in one call, use `registerTenDlc`, which is described in [How do I add a 10DLC campaign?](how-do-i-add-a-10dlc-campaign.md).

## 4. Read the vetting

Once the brand is registered, `GET /v3/channels/sms/US/TEN_DLC` carries `compliance.brand.vetting`. You never send it: `PATCH` on the market ignores `id` and `vetting` if you send the brand back as read.

The `status` is one of `PENDING`, `UNSCORE`, `ACTIVE`, `FAILED` or `EXPIRED`, and carriers read the score of an `ACTIVE` vet only. The score runs from 0 to 100, and `vetting` is `null` while Sent holds no vetting record for the brand. [How do I check my 10DLC vetting score?](how-do-i-check-my-10dlc-vetting-score.md) reads it.

## Related

- [How do I add a 10DLC campaign?](how-do-i-add-a-10dlc-campaign.md)
- [How do I check my 10DLC vetting score?](how-do-i-check-my-10dlc-vetting-score.md)
- [How do I test 10DLC registration without filing?](how-do-i-test-10dlc-registration-without-filing.md)
- [10DLC Registration Guide](https://docs.sent.dm/start/advanced/10dlc-registration), for the brand name rule
- [Managing channels](https://docs.sent.dm/start/guides/managing-channels), for adding the market and reading it
- [Compliance and 10DLC issues](https://docs.sent.dm/troubleshooting/compliance), for what each identity field must match
- [Sandbox Mode](https://docs.sent.dm/reference/api/test-mode)
- [Get one SMS market](https://docs.sent.dm/reference/api/channels/SentDmServicesEndpointsCustomerAPIv3ChannelsMarketGetSmsMarketEndpoint), for `compliance.brand.vetting`
