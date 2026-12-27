# How long does 10DLC approval take?

The 10DLC Registration Guide says most submissions come back approved within 1 to 3 business days. The troubleshooting guide says the registration with The Campaign Registry (TCR) typically completes within 3 to 7 business days after your Sent compliance form is approved.

Nothing on your side speeds up a review that is with the registry or the carriers. Both statements are from the Sent docs, and this repository adds no estimate of its own.

## 1. What the docs say, step by step

1. Sent's compliance team reviews the submission and gives feedback before it reaches TCR. Most submissions come back approved within 1 to 3 business days.
2. After the Sent form is approved, TCR registration typically completes within 3 to 7 business days.
3. When the carriers approve the campaign, Sent acquires a phone number. The channel guide says requesting specific area codes can extend this window.
4. A rejection goes back to you with steps for resubmission. There is no limit on resubmissions, but repeated submissions that do not address the stated issues may delay review.
5. If a form field is unclear, support at support@sent.dm typically responds within 1 business day.

The library carries the same facts as `TIME_FACTS`, each with the page it comes from, and the console shows them next to the wizard:

```ts
import { TIME_FACTS } from './src/index';

for (const fact of TIME_FACTS) console.log(`${fact.text} (${fact.source})`);
```

## 2. What a market reads while you wait

| Market status | `reason_code` | Meaning |
| --- | --- | --- |
| `PROVISIONING` | `CHANNEL_011` | Sent is setting the market up. Nothing is required from you. |
| `PENDING_REVIEW` | `CHANNEL_009` | With the registry or the carriers. Nothing either side can hurry. |
| `PROVISIONING` | `CHANNEL_010` | The carriers elected the campaign and Sent is acquiring a number. |
| `ACTIVE` | none | The sender is live. |

A US 10DLC market can show `PENDING_REVIEW` before Sent files the registration with TCR.

## 3. Sends fail while you wait

Until the campaign is approved and a number is bound to it, the account has no US sender. A send to a US number ends as `FAILED` with reason code `DELIVERY_003` before any carrier is involved. It is not carrier filtering and not a bug in your setup. There is no shared US sender to test over, and Sent never sends US SMS from an unregistered number, so retrying gains nothing. Hold US sends in your application and release them once the market is `ACTIVE`.

## 4. Be told when it moves

Subscribe a webhook to the `channel` event family. For a 10DLC market the events that mark the wait are:

| `event` | When it fires |
| --- | --- |
| `channel.submitted` | The registration is filed. It fires for a first filing and for a resubmission. |
| `channel.approved` | The carriers elect the campaign and the sender is being acquired. The market cannot send until `channel.activated`. |
| `channel.activated` | The sender is live and the market can carry traffic. |

`channel.changes_requested` arrives when something needs correcting, and `channel.rejected` when the registry rejected the campaign. [How do I follow 10DLC status changes with webhooks or polling?](how-do-i-follow-10dlc-status-changes-with-webhooks-or-polling.md) sets the receiver up.

## 5. Poll when you cannot receive a webhook

`watchMarket` reads `GET /v3/channels/sms/US/TEN_DLC` on an interval and calls you with what changed between two reads. Pass an `AbortSignal` to stop it.

```ts
import { createRegistrationApi, watchMarket } from './src/index';

const api = createRegistrationApi({ apiKey: process.env.SENT_DM_API_KEY ?? '', baseUrl: process.env.SENT_BASE_URL });
const stop = new AbortController();
setTimeout(() => stop.abort(), 5 * 60_000);

await watchMarket(api, {
  profileId: process.env.PROFILE_ID,
  intervalMs: 30_000,
  signal: stop.signal,
  onChange: (changes, market) => {
    for (const change of changes) console.log(change.summary);
    if (market?.status === 'ACTIVE') stop.abort();
  },
  onError: (error) => console.error('read failed, trying again', error),
});
```

`waitForStatus(api, ['ACTIVE', 'ACTION_NEEDED'])` resolves once the market reaches one of the statuses you name, or with `null` at its timeout. A failed read in `watchMarket` is reported to `onError` and the next read tries again.

## Related

- [How do I add a 10DLC campaign?](how-do-i-add-a-10dlc-campaign.md)
- [Why is my 10DLC campaign in ACTION_NEEDED?](why-is-my-10dlc-campaign-in-action-needed.md)
- [How do I follow 10DLC status changes with webhooks or polling?](how-do-i-follow-10dlc-status-changes-with-webhooks-or-polling.md)
- [10DLC Registration Guide](https://docs.sent.dm/start/advanced/10dlc-registration), for the 1 to 3 business days
- [Compliance and 10DLC issues](https://docs.sent.dm/troubleshooting/compliance), for the 3 to 7 business days and `DELIVERY_003`
- [Managing channels](https://docs.sent.dm/start/guides/managing-channels), for the number and the status table
- [Events Reference](https://docs.sent.dm/start/webhooks/event-types), for the `channel` events
