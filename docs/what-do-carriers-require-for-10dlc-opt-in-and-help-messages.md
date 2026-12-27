# What do carriers require for 10DLC opt in and help messages?

Carriers want explicit consent shown before a person submits, and three documented autoresponses: one for START, one for STOP and one for HELP. Each autoresponse has required elements, and each sample message carries your brand name and the opt out words.

The registration guide says that if a 10DLC registration keeps getting rejected, the opt in form is usually why. Missing even one element is enough to fail.

## 1. The opt in form

If you collect consent with a web or paper form, it needs all of these, clearly visible before the person submits and not buried in fine print:

1. The program name: who is texting and what the program is.
2. A concrete message frequency, such as "Max 4 msgs/month". "Frequency may vary" is not concrete.
3. A cost warning: "Msg & data rates may apply".
4. Opt out information: "Reply STOP to opt out" or "Text STOP to cancel".
5. Direct links to your privacy policy and your terms of service.
6. The full disclaimer or its equivalent: you are opting in to receive the message types from the brand, message and data rates may apply, message frequency may vary, reply HELP for help or STOP to opt out, and no mobile information will be sold or shared with third parties for promotional or marketing purposes.
7. Consent that is voluntary, distinct and explicit, typically an unchecked optional checkbox. The checkbox cannot be pre checked.

For marketing, the language must make clear that the messages are promotional. For charity or political campaigns, say whether donations will be solicited. Spoken consent for a marketing use case requires a double opt in. Your privacy policy must be live and must mention SMS or messaging communications.

The form lives on your site, so the library cannot see it. It checks the narrative you register as `message_flow` instead: where opt in happens, that the box starts unchecked, and that consent is not a condition of purchase.

## 2. Do not bundle consent

The troubleshooting guide calls merging the marketing opt in with a mandatory agreement "bundled consent" and says it is broadly non compliant. Present marketing consent as a separate, optional, unchecked checkbox. A person who leaves it unchecked must still be able to finish the purchase or sign up. For US SMS, freely given consent that is not bundled with other agreements is a strict requirement, not a best practice.

`validateCampaign` raises `flow_condition` when the narrative does not say that consent is not a condition of purchase, and `flow_unchecked` when a web flow does not say the box starts unchecked.

## 3. The three autoresponses

| Reply | Triggered by | Required elements |
| --- | --- | --- |
| Opt in confirmation | START or a related keyword | Brand name, Reply HELP for help, Reply STOP to opt out, Msg and data rates may apply, Msg frequency may vary. |
| Opt out confirmation | STOP or a related keyword | Brand name, confirmation that the person is unsubscribed, notice that no more messages will be sent. |
| Help response | HELP or a related keyword | Brand name, and an email, toll free number or URL where support can be reached. |

## 4. Sample messages

Submit at least one sample for each use case and at most five across the campaign. A standard campaign with one use case needs at least two. Include the brand name and the opt out instructions in every sample, and choose examples that match your real traffic: carriers flag mismatches between the registered use case and the actual messages.

## 5. Check a draft

`validateCampaign` finds what is missing before Sent or a reviewer does. Errors are requests Sent would refuse. Warnings are wording checks from the guides, and they can be wrong for an odd but valid text.

```ts
import { sampleDraft, validateCampaign } from './src/index';

const { brand, campaign } = sampleDraft();
const draft = {
  ...campaign,
  opt_out_message: 'You have been unsubscribed.',
  help_message: 'Reply with questions and we will answer.',
  message_flow: 'Customers tick a box on our booking page when they book a visit.',
};
const result = validateCampaign(draft, undefined, { brandName: brand.business_name });
for (const warning of result.warnings) console.log(warning.code, warning.path, '->', warning.fix);
```

| Warning code | What it looks for |
| --- | --- |
| `opt_in_elements` | The brand name, HELP, STOP, "data rates" and "frequency" in the START reply. |
| `opt_out_elements` | The brand name, that the person is unsubscribed, and that no more messages will be sent. |
| `help_elements` | The brand name and an email, number or URL. |
| `sample_elements` | The brand name and the word STOP in each sample message. |
| `keyword_missing` | START, STOP and HELP in their keyword lists. |
| `keyword_overlap` | A keyword that sits in both the opt in and the opt out list. |
| `flow_vague` | A consent narrative under 120 characters. |
| `flow_unchecked` | A web flow that does not say the box starts unchecked. |
| `flow_condition` | A narrative that does not say consent is not a condition of purchase. |
| `flow_double_opt_in` | Spoken consent for marketing with no second confirmation step. |

With this draft, `opt_out_elements` fires because the reply names no brand and does not say that no more messages will be sent. `help_elements` fires because the reply names no brand and gives no email, number or URL. The three `flow_` warnings fire because the narrative is short, never says the box starts unchecked, and never says that consent is not a condition of purchase.

## Related

- [How do I add a 10DLC campaign?](how-do-i-add-a-10dlc-campaign.md)
- [Why is my 10DLC campaign in ACTION_NEEDED?](why-is-my-10dlc-campaign-in-action-needed.md)
- [10DLC Registration Guide](https://docs.sent.dm/start/advanced/10dlc-registration), for the form, autoresponse and sample message rules
- [Compliance and 10DLC issues](https://docs.sent.dm/troubleshooting/compliance), for bundled consent
- [Managing channels](https://docs.sent.dm/start/guides/managing-channels), for the `message_flow` rules
