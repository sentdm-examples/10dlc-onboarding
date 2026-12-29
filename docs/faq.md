# FAQ

Answers come from the Sent docs and from what the code in this repository does. Longer answers are in the question pages listed in the [documentation index](README.md).

## What is 10DLC?

10DLC stands for 10-Digit Long Code. It is the US registration system for A2P (Application-to-Person) SMS, which is messages sent by software to people. Registration happens through The Campaign Registry (TCR), and Sent submits it on your behalf. See [What is 10DLC and do I need it?](what-is-10dlc-and-do-i-need-it.md).

## Do I have to register to text US numbers?

Yes. The troubleshooting guide says 10DLC registration is mandatory for all A2P SMS to US numbers, and that Sent never sends US SMS from an unregistered number.

## What are a brand and a campaign?

A brand is your business identity: legal name, address and tax ID. A campaign describes the messages: what you send, who receives them, how they opted in, and sample messages. The registry checks the brand against business records, and a person reviews the campaign. See [How do I register a 10DLC brand?](how-do-i-register-a-10dlc-brand.md) and [How do I add a 10DLC campaign?](how-do-i-add-a-10dlc-campaign.md).

## Should the brand name be my legal name?

Usually not. The registration guide says the brand name should be how customers know you, as on your website and receipts, because it appears in your messages. The legal name has its own field and must match the name tied to your tax ID.

## How many use cases and sample messages can a campaign have?

One to five use cases, at least one sample message for each use case, and at most five samples across the campaign. A standard campaign with a single use case needs at least two samples. `MIXED` and `LOW_VOLUME` cannot be chosen, because Sent derives them from the volume and the use cases. See [Which brand type and use case do I pick for 10DLC?](which-brand-type-and-use-case-do-i-pick-for-10dlc.md).

## What does `volume` mean?

The number of messages you expect the campaign to send per day, sent as a positive whole number in a string, such as `"1000"`. Below 2,000 a day the campaign qualifies for low volume. At 2,000 or more it registers at the standard tier. Submission to The Campaign Registry locks the tier.

## Can I change a campaign after I submit it?

Only until it is filed with TCR, and again when Sent asks you to correct it. The correction sends the campaign back for review. A change that would move a submitted campaign between the low and standard tiers is refused with `CONFLICT_017`. Add a new campaign to register at the other tier. See [Why is my 10DLC campaign in ACTION_NEEDED?](why-is-my-10dlc-campaign-in-action-needed.md).

## What does ACTION_NEEDED mean?

Something is missing or was sent back, and nothing progresses until you act. Read `reason_code` of the market, from `CHANNEL_001` to `CHANNEL_005`, and do not parse `reason`, because its wording may improve. A campaign can also have the status `ACTION_NEEDED` on its own.

## My campaign was declined. What now?

The carriers declined it. Sent emails the details and asks for any correction needed. Contact support to have it refiled. If every campaign of the market is declined, the market reads `ACTION_NEEDED` with `CHANNEL_003`.

## Why does a rejection code not say what to fix?

The codes 805, 806 and 851 give a category of problem and not specific guidance. Campaign review is done by a person, so the documented content rules for opt in forms, autoresponses and sample messages exist to remove grounds for rejection.

## What does the vetting score do?

`compliance.brand.vetting` carries a score from 0 to 100, the figure US carriers set 10DLC throughput by. Carriers read the score of an `ACTIVE` vet only. It is read only, and it is `null` while Sent holds no vetting record. See [How do I check my 10DLC vetting score?](how-do-i-check-my-10dlc-vetting-score.md).

## How long does approval take?

The registration guide says most submissions come back approved within 1 to 3 business days. The troubleshooting guide says the registry registration typically completes within 3 to 7 business days after your Sent compliance form is approved. Nothing on your side speeds up a review. See [How long does 10DLC approval take?](how-long-does-10dlc-approval-take.md).

## Why does a US send fail with `DELIVERY_003`?

The account has no US sender yet. Until the campaign is approved and a number is bound to it, a send to a US number ends as `FAILED` before any carrier is involved. Hold US sends and release them once the market is `ACTIVE`.

## Do agencies and platforms register each client?

Yes. Each business needs its own registration, and clients cannot be bundled under one campaign. A sender profile for each customer holds each registration, and you scope requests with `x-profile-id`. See [How do I register 10DLC campaigns for each customer of a platform?](how-do-i-register-10dlc-campaigns-for-each-customer-of-a-platform.md).

## Can I test without filing a registration?

Yes, two ways. The offline mock in this repository answers the 10DLC endpoints and files nothing. Against Sent, a write with `"sandbox": true` is validated and applies nothing. See [How do I test 10DLC registration without filing?](how-do-i-test-10dlc-registration-without-filing.md).

## Does the console file anything with my real key?

No. A real key makes the console read only, and the library client throws `WritesDisabledError` for every write unless it is made with `allowWrites: true`. The console files only into the offline mock. With `CONSOLE_SANDBOX_WRITES=true` a console on a real key sends its writes with `sandbox: true`: Sent validates them and applies nothing. See [Security](security.md).

## How do I know when a status changes?

Subscribe a webhook to the `channel` events. `event` says what happened and `payload.status` says whether the market can send. Without a webhook, `watchMarket` polls the market. See [How do I follow 10DLC status changes with webhooks or polling?](how-do-i-follow-10dlc-status-changes-with-webhooks-or-polling.md).

## What does the console store?

Redacted `channel` events: the status, the reason, the market, and for the brand only its name, whether it is inherited and its vetting. It stores no tax ID, address or contact, and it never stores the API key. With no database the events stay in memory.

## What do carriers want in an opt in form?

The program name, a concrete message frequency, a cost warning, opt out information, links to the privacy policy and the terms, and consent that is voluntary, explicit and not pre checked. See [What do carriers require for 10DLC opt in and help messages?](what-do-carriers-require-for-10dlc-opt-in-and-help-messages.md).

## Does this send messages or provision numbers?

No. It covers brand and campaign registration and the status of the markets. Sending messages and adding numbers use other Sent endpoints. See [Limitations](limitations.md).
