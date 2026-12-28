# What is 10DLC and do I need it?

10DLC stands for 10-Digit Long Code. It is the US registration system for A2P (Application-to-Person) SMS, which is messages that software sends to people. If you send SMS to US numbers from an application, you need it: the Sent troubleshooting guide says 10DLC registration is mandatory for all A2P SMS to US numbers, and that Sent never sends US SMS from an unregistered number.

## Who has to register

Every business that texts US numbers from software, once for each business. A platform that sends for its customers registers each customer on its own: clients cannot be bundled under one campaign, and a sender profile for each customer holds each registration. See [How do I register 10DLC campaigns for each customer of a platform?](how-do-i-register-10dlc-campaigns-for-each-customer-of-a-platform.md).

## Brand and campaign

A registration has two parts, and both go through The Campaign Registry (TCR), which Sent files with on your behalf.

| Part | What it is | What happens to it |
| --- | --- | --- |
| Brand | Your business identity: legal name, address, tax ID and the type of entity | The registry checks it against business records and gives it a vetting score, which US carriers use to set throughput |
| Campaign | The messages: what you send, who receives them, how they agreed, and sample messages | A person reviews it, and the carriers can decline it |

Register the brand first, then the campaign: [How do I register a 10DLC brand?](how-do-i-register-a-10dlc-brand.md) and [How do I add a 10DLC campaign?](how-do-i-add-a-10dlc-campaign.md).

## What happens without it

A send to a US number ends as `FAILED` with `DELIVERY_003` before any carrier is involved, until a campaign is approved and a number is bound to it. Hold US sends and release them once the market is `ACTIVE`. [How long does 10DLC approval take?](how-long-does-10dlc-approval-take.md) gives the times the Sent docs state, and [Why is my 10DLC campaign in ACTION_NEEDED?](why-is-my-10dlc-campaign-in-action-needed.md) says what to do when a registration stops.

## Try it

```bash
npm install
npm run demo
```

The demo runs the wizard and the status board against an offline mock of Sent, so you can walk through a registration without filing one.
