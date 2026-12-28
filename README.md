<p align="center">
  <img src="docs/banner.svg" alt="10DLC onboarding for Sent: a status board with Juniper Home Services in review, Harbor Bike Repair needing action and Maple Street Dental live, above the six steps of the registration wizard" width="100%">
</p>

# 10DLC Onboarding for Sent: an open source US 10DLC registration dashboard and wizard for brands and campaigns

**An open source console and TypeScript library that register a US 10DLC brand and campaign on [Sent](https://sent.dm), show where every sender profile and market stands, and say in plain words what to fix when a campaign comes back as ACTION_NEEDED.** The wizard checks each field against the compliance catalog before anything is sent. The status board only reads, so it works with nothing but an API key.

<p>
  <a href="https://github.com/sentdm-examples/10dlc-onboarding/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/sentdm-examples/10dlc-onboarding/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Node 22" src="https://img.shields.io/badge/node-22-339933?logo=node.js&logoColor=white">
  <img alt="TypeScript strict" src="https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white">
  <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-000000?logo=next.js&logoColor=white">
  <img alt="License MIT" src="https://img.shields.io/badge/license-MIT-green.svg">
</p>

**Who it is for.** You send texts to US numbers for yourself or for many customers, and you have to register each business with The Campaign Registry before the carriers deliver. That means SaaS platforms, agencies and resellers with a sender profile for each customer, developers who file the registration through the API, and support teams who chase a campaign that is stuck in review. It includes a registration wizard, a checklist, a status board, a campaign editor, a webhook receiver for status changes and an offline mock of Sent with scripted reviews.

Looking for: how to register a 10DLC brand and campaign through the API, a 10DLC registration wizard, a 10DLC status dashboard for every customer of a platform, why a campaign is in ACTION_NEEDED and how to fix it, checking a brand vetting score, a compliance checklist per country, validating sample messages and opt in language before a carrier review, registering 10DLC for each sender profile, following a registration with signed channel webhooks, and testing a registration without filing one.

Key Sent integration files:

- [`src/sent-client.ts`](src/sent-client.ts) is the only file that calls the Sent SDK. Its reads are `GET /v3/channels`, `GET /v3/channels/sms/{country}/compliance`, `GET /v3/channels/sms/US/TEN_DLC` and its campaigns, and `GET /v3/sender-profiles`. Its writes are guarded: a client is read only unless it is made with `allowWrites: true`.
- [`src/validate.ts`](src/validate.ts) and [`src/catalog.ts`](src/catalog.ts) read the compliance catalog and check a brand and a campaign against it: required fields, lengths, formats, use cases, volume as a whole number, samples, keywords and the opt in and help replies.
- [`src/lifecycle.ts`](src/lifecycle.ts) and [`src/explain.ts`](src/explain.ts) hold the state machine of the statuses and the plain words for each reason code, campaign status and vetting status.
- [`src/onboard.ts`](src/onboard.ts) files a registration, adds a campaign and sends only the changed fields of a correction, each with an idempotency key.
- [`src/webhook.ts`](src/webhook.ts) and [`src/signature.ts`](src/signature.ts) accept the signed `channel` events over the raw bytes, with a replay window, and record each once.

More detail is in [architecture](docs/architecture.md), [going live](docs/going-live.md), [security](docs/security.md), [limitations](docs/limitations.md) and the [FAQ](docs/faq.md).

## Run it

1. Clone it and install: `git clone https://github.com/sentdm-examples/10dlc-onboarding.git && cd 10dlc-onboarding && npm install`
2. Try it offline: `npm run demo`. Open the address it prints. Nine fictional businesses are on the board, from live to declined. It needs no account, no key and no `.env`, and it files nothing.
3. Read your own account: copy `.env.example` to `.env`, set `SENT_DM_API_KEY`, and run `npm run board`. The terminal shows every sender profile and market with its stage. The command only reads.
4. Open the console on your account: `npm run dev`. With a real key it only reads, so it cannot file or change a registration.
5. Check everything: `npm run check` runs the typecheck, the lint, the prose lint, the tests and the dependency audit.

Requires Node.js 22.13 or later. Steps 2 and 5 are what the `fresh-clone` job of CI runs on a new checkout.

## Use the library in your code

The library in `src/` needs only the Sent SDK and runs on Node 22. Copy `src/` into your project, or import it from a checkout of this repository.

```ts
import { buildBoard, createRegistrationApi, explainMarket, registerTenDlc, sampleDraft } from './src/index';

// Reads: the key is enough.
const reader = createRegistrationApi({ apiKey: process.env.SENT_DM_API_KEY ?? '', baseUrl: process.env.SENT_BASE_URL });
const board = await buildBoard(reader);
for (const row of board.rows) console.log(row.owner, row.status, row.stage.label, row.explanation.headline);

// Writes: opt in with allowWrites, and keep sandbox on while you build, so that Sent validates and applies nothing.
const writer = createRegistrationApi({ apiKey: process.env.SENT_DM_API_KEY ?? '', baseUrl: process.env.SENT_BASE_URL, allowWrites: true, sandbox: true });
const { brand, campaign } = sampleDraft();
const { market } = await registerTenDlc(writer, { brand, campaign, profileId: process.env.PROFILE_ID, idempotencyKey: 'register-juniper-1' });
console.log(explainMarket(market).headline);
```

`registerTenDlc` throws `ValidationFailed` with every finding before a request leaves. [How do I register a 10DLC brand?](docs/how-do-i-register-a-10dlc-brand.md) and [How do I add a 10DLC campaign?](docs/how-do-i-add-a-10dlc-campaign.md) go through each call.

## Demo

```bash
git clone https://github.com/sentdm-examples/10dlc-onboarding.git && cd 10dlc-onboarding && npm install
npm run demo   # open the address it prints (add ?view=present for the business view)
npm run board  # in a second terminal: SENT_DM_API_KEY=mock_key_for_offline_demo_only SENT_BASE_URL=http://127.0.0.1:4710 npm run board
```

<p align="center"><img src="docs/demo.gif" alt="A recording of the console: the status board shows businesses in review, needing action and live, the wizard registers Birch Law Office from sample data, the review moves it forward until it is live, and the campaign editor corrects Harbor Bike Repair" width="800"></p>

The mock files nothing and has a review simulator under the board: choose the script a registration follows (approved, action needed then approved, declined) and move its review one step at a time. The console, the library, the signed webhooks and the validation are the real code.

## How it works

A business is registered once, as a brand and at least one campaign, and the review runs outside your code. Sent checks the submission first, files it with The Campaign Registry, and tells you each change as a signed `channel` webhook.

<p align="center">
  <picture>
    <source media="(max-width: 600px)" srcset="docs/flow-narrow.svg">
    <img src="docs/flow.svg" alt="A swimlane diagram with four lanes: your app collects the brand and campaign, the console and library validate them against the compliance catalog, Sent opens the US TEN_DLC market and files it, the registry and carriers review the campaign, Sent posts a signed channel webhook, the console explains what to fix, and a corrected campaign goes back for review until the market is ACTIVE" width="100%">
  </picture>
</p>

1. The wizard reads `GET /v3/channels/sms/US/compliance` and checks every field as you type: required fields, lengths, formats, the use case list and the volume.
2. Errors are what Sent would refuse. Warnings are what the registration guide says reviewers look for: the brand name and STOP in each sample, the three automatic replies, the unchecked box.
3. `POST /v3/channels/sms` opens the US `TEN_DLC` market with the brand and the campaign. The market reads `PENDING_REVIEW` while the registry and the carriers decide.
4. A campaign is `ACTIVE`, `PENDING_REVIEW`, `ACTION_NEEDED`, `DECLINED` or `INACTIVE`, and the market's status follows its campaigns. The board explains each one and names who moves next.
5. A campaign that came back changes with `PATCH .../campaigns/{id}`. Only the changed fields are sent, and the correction goes back for review.
6. Each `channel` event moves the state machine: filed, changes requested, approved, rejected, live or stopped. The activity page shows them, and polling covers a host that cannot receive a webhook.

## Screenshots

<table width="100%">
  <tr><td width="50%"><img src="docs/screenshots/board.png" alt="The status board with a card for each business: Birch Law Office not started, Cedar Pet Care rejected, Harbor Bike Repair needing a correction, Juniper Home Services in review, and live businesses, each with its brand, vetting and campaign status" width="100%"><br><sub>The status board: one card for each market, sorted so what waits on you comes first.</sub></td><td width="50%"><img src="docs/screenshots/wizard-identity.png" alt="Step one of the wizard, Business identity, with the sample data for Juniper Home Services filled in and the six steps listed above the form" width="100%"><br><sub>The wizard starts with the business identity and checks each field against the catalog.</sub></td></tr>
  <tr><td width="50%"><img src="docs/screenshots/wizard-review.png" alt="The review step of the wizard: nothing Sent would refuse, nothing reviewers look for, and the brand and campaign summary" width="100%"><br><sub>The review lists what Sent would refuse and what reviewers look for, then shows the request.</sub></td><td width="50%"><img src="docs/screenshots/campaign-fix.png" alt="The campaign editor for Harbor Bike Repair with the reason Sent gave, the edited consent narrative, the one field that will be sent and the request" width="100%"><br><sub>The campaign editor sends only the fields that changed after ACTION_NEEDED.</sub></td></tr>
  <tr><td width="50%"><img src="docs/screenshots/checklist.png" alt="The checklist for the US 10DLC market, grouped into business identity, brand, campaign and messages, with the time and cost panel under it" width="100%"><br><sub>The checklist is built from the compliance catalog, with what the docs say about time and cost.</sub></td><td width="50%"></td></tr>
</table>

The screenshots are from `npm run demo`, so they show the local stand in for Sent and fictional businesses, not a real account. Each image is a 1280 by 800 view.

## Configuration

| Setting | What it is |
| --- | --- |
| `SENT_DM_API_KEY` | The Sent API key. Server only. With only this set the console and `npm run board` read your account. |
| `SENT_DM_WEBHOOK_SECRET` | The signing secret of the webhook for `channel` events. Several, separated by commas, while one is rotated. |
| `CONSOLE_PASSWORD` | Optional locally, required with a real key in production. Protects the board. |
| `SESSION_SECRET` | At least 32 characters. Signs the session cookie when a password is set. |
| `DATABASE_URL` or `POSTGRES_URL` | Optional. A Postgres database that keeps the received events over a restart. |
| `SENT_BASE_URL` | Optional. Another API address, such as the offline mock. A loopback address turns on writes to the mock. |
| `SENT_SANDBOX` | Optional. `true` makes the library's writes ask Sent to validate and apply nothing. |
| `CONSOLE_READ_ONLY` | Optional. `true` keeps the console read only even against the mock. |
| `BOARD_MAX_PROFILES` | Optional. How many sender profiles the board reads, 1 to 500. Default 50. |

`TRUST_PROXY`, `PUBLIC_BASE_URL`, `CONSOLE_NAME` and `PORT` are in [going live](docs/going-live.md).

## What is in the box

- A library in `src/`: catalog parser, validators, the state machine, plain word explanations, board builder, request builders, register and fix flows, polling, signature check and event store.
- A Next.js console: a status board for every sender profile and market, a six step wizard, a checklist for any country the catalog lists, a campaign editor for ACTION_NEEDED fixes, an activity page for webhooks and a panel with what the docs say about time and cost.
- `npm run board`, which prints the same board in the terminal and needs only the key.
- An offline mock of Sent with the v3 shapes, sandbox, idempotency keys, signed channel events and three scripted lifecycles: approved, action needed then approved, declined.
- `npm run setup:webhook`, which creates the `channel` webhook, inheritable when you ask, and saves its secret.
- A Dockerfile, Render and Vercel settings, nine question pages, a manual test plan and a testing record.

## Deploy

<p>
  <a href="https://render.com/deploy?repo=https://github.com/sentdm-examples/10dlc-onboarding"><img src="https://render.com/images/deploy-to-render-button.svg" alt="Deploy to Render"></a>
  <a href="https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fsentdm-examples%2F10dlc-onboarding&env=SENT_DM_API_KEY%2CCONSOLE_PASSWORD%2CSESSION_SECRET%2CSENT_SANDBOX&envDescription=The%20Sent%20API%20key%2C%20a%20password%20for%20the%20console%2C%20a%20session%20secret%20of%2032%20characters%20or%20more%2C%20and%20true%20to%20keep%20the%20library%20in%20sandbox%20mode.&envLink=https%3A%2F%2Fgithub.com%2Fsentdm-examples%2F10dlc-onboarding%2Fblob%2Fmain%2Fdocs%2Fgoing-live.md%23vercel&project-name=10dlc-onboarding&repository-name=10dlc-onboarding&stores=%5B%7B%22type%22%3A%22integration%22%2C%22integrationSlug%22%3A%22neon%22%2C%22productSlug%22%3A%22neon%22%7D%5D"><img src="https://vercel.com/button" alt="Deploy with Vercel"></a>
</p>

**`SENT_SANDBOX` is `true` in the Render blueprint and in the Vercel button, and the console is read only against a real key, so a first deploy files nothing.**

- Render builds the [`Dockerfile`](Dockerfile) as one always on web service with a Postgres database, checks `/healthz`, and asks for the Sent key, the console password and the webhook secret. [`render.yaml`](render.yaml) holds the choices.
- Vercel runs the console as functions. Functions share no memory, so the button adds a Neon Postgres database through the Vercel integration, and the console keeps the events it receives there. [`vercel.json`](vercel.json) holds the region and the framework.
- Docker runs anywhere: `docker build -t tendlc-onboarding .` then `docker run -p 3000:3000 -e SENT_DM_API_KEY=... -e CONSOLE_PASSWORD=... -e SESSION_SECRET=... tendlc-onboarding`.

### The webhook comes second

Sent shows a webhook's signing secret once, when the webhook is created, and the webhook needs the public address, which a host gives you only after the first deploy. So every host takes two steps:

1. Deploy. The board loads, and `POST /webhooks/sent` answers `503` until the secret is set.
2. From a machine that has the key, register the webhook for the address and save the secret: `npm run setup:webhook -- https://your-address --write-env --inheritable`. Put `SENT_DM_WEBHOOK_SECRET` from the output into the host and redeploy.

## Good to know

- Status lives on the market and not on the brand or the profile. A profile can be live in one country and in review in another.
- A list read does not check a market's requirements. The board reads each market that is not `ACTIVE` on its own path to show the checked reason.
- Read `reason_code`, never the `reason` sentence: the docs say its wording may improve. The board shows the sentence as Sent wrote it, next to the explanation.
- A campaign changes only until it is filed with The Campaign Registry and again when Sent asks for a correction. A filed campaign cannot move between low and standard volume.
- A platform registers each customer as its own brand and campaign. Clients cannot be bundled under one campaign.
- The offline demo simulates Sent. What was run is in the [testing record](docs/testing-record.md).

## Project layout

```text
10dlc-onboarding/
├── .github/                                 CI, CodeQL, dependency review, Dependabot
│   └── workflows/                           ci, codeql and dependency review
├── app/                                     Next.js pages and routes
│   ├── api/                                 The console API, one dispatcher over the route table
│   ├── webhooks/                            POST /webhooks/sent
│   ├── healthz/                             GET /healthz
│   ├── onboard/, checklist/, campaigns/     The wizard, the checklist and the campaign editor
│   ├── activity/, sign-in/                  Webhook events and the sign in page
│   └── layout.tsx, page.tsx, globals.css    The frame, the status board and the styles
├── components/                              Board, wizard, editor, checklist, activity, field and shell components
├── docs/                                    Guides, reference and the testing record
│   ├── how-*.md, why-*.md, what-*.md        Pages that answer one question each
│   ├── architecture.md, security.md         Which file decides what, and what the code checks
│   ├── going-live.md, faq.md                Real keys, hosts and common questions
│   ├── limitations.md                       What the console and library cover
│   ├── manual-test-plan.md                  Steps for a person
│   ├── testing-record.md                    What ran, when, with what result
│   ├── banner.svg, flow*.svg                README images
│   ├── social-preview.svg                   Social preview
│   ├── demo.gif                             Recording of the offline demo
│   └── screenshots/                         Screenshots of the offline demo
├── e2e/                                     Playwright suite, the GIF recorder and the screenshot script
│   ├── tests/                               Specs
│   └── support/                             Fixtures, axe helper, demo starter
├── lib/                                     Browser side code
│   └── client/                              API calls, session, hooks, formatting
├── public/                                  The Inter font of the console
├── scripts/                                 Offline demo and tools
│   ├── mock-sent.ts                         Offline stand in for Sent
│   ├── demo.ts                              npm run demo
│   ├── board.ts                             npm run board
│   ├── setup.ts, env-file.ts                Creates the webhook and saves its secret
│   └── lint-prose.ts, check-counts.ts       Prose lint, README counts
├── src/                                     The library
│   ├── sent-client.ts                       The only file that imports the Sent SDK
│   ├── types.ts, errors.ts                  API shapes and errors
│   ├── catalog.ts, catalog-fixtures.ts      The compliance catalog parser and bundled answers
│   ├── validate.ts, wizard.ts               Rules for a brand and a campaign, wizard steps and fields
│   ├── lifecycle.ts, explain.ts             The state machine and the plain words
│   ├── board.ts, checklist.ts, facts.ts     Status board, checklist, what the docs say about time and cost
│   ├── requests.ts, onboard.ts              Request bodies, register and fix flows
│   ├── poll.ts, events.ts                   Polling and the channel event parser
│   ├── signature.ts, webhook.ts             Webhook signature check and receiver
│   ├── store.ts, postgres-store.ts          Event stores
│   ├── api.ts, http.ts, rate-limiter.ts     The route table, request helpers, rate limits
│   ├── config.ts, runtime.ts, sessions.ts   Settings, shared runtime, session cookie
│   └── next-handler.ts, index.ts            Next.js glue and the public exports
├── tests/                                   Unit and integration tests
├── AGENTS.md, CONTRIBUTING.md               For people and tools that change the code
├── SECURITY.md, LICENSE                     Reporting a problem, MIT license
├── Dockerfile, render.yaml, vercel.json     The image and the Render and Vercel settings
├── biome.json, next.config.ts               The lint settings and the headers
├── package.json, tsconfig.json, .env.example  Scripts, compiler settings and settings
└── README.md                                This file
```

## Testing

```bash
npm test         # unit and integration tests against the mock of Sent
npm run check    # typecheck, lint, prose lint, tests, dependency audit
npm run e2e      # Playwright on Chrome against the offline demo (E2E_GROUP=firefox or webkit for the other browsers)
```

- `npm test`: 895 unit and integration tests pass. They run the real library, the route table and the console API against the mock of Sent: every validation rule, the state machine, the three scripted lifecycles, the write guard, idempotency, sandbox, signed webhooks and the Postgres store.
- Playwright on Chrome: 179 tests pass in CI, at desktop width, at 390 by 844 with touch and against a read only console, with an axe scan of every page and state (no rule switched off) and keyboard checks.
- The same suite runs on three more browsers in CI, with no retries. A test that is not meant for a browser is left out of its count:
  - Firefox: 176 tests pass.
  - WebKit: 176 tests pass.
  - WebKit with an iPhone 13 profile: 179 tests pass.
- The `fresh-clone` job installs a new checkout, starts the demo and prints the board in the terminal, as the steps above say.
- CI: `build`, `e2e (chrome)`, `docker (amd64)`, `e2e (firefox)`, `e2e (webkit)`, `fresh-clone`, `CodeQL` and `Dependency review` pass, and code scanning has 0 open alerts.

Every run, date, count and duration is in [docs/testing-record.md](docs/testing-record.md). [AGENTS.md](AGENTS.md) says how to add a test, and the [manual test plan](docs/manual-test-plan.md) has the steps for a person.

## Security

Details are in [docs/security.md](docs/security.md). [SECURITY.md](SECURITY.md) says how to report a problem.

- With a real key the console only reads. The Sent client it makes cannot write, and its write routes answer 403, so a registration is never filed from it.
- A live key in production needs `CONSOLE_PASSWORD`. Without one the console refuses to show the account.
- A webhook is read only after its signature matches over the raw bytes within five minutes, and it is recorded once under its `webhook-id`. Only a redacted copy is kept: no tax id, no address, no contact.
- State changing routes check the origin, are rate limited per address and validate every field. A content security policy allows only the console's own origin.
- The key and the secret stay in the environment and never reach a log or a page.

## FAQ

**What is 10DLC onboarding for Sent?**

An open source console and library, in TypeScript, for registering a US 10DLC brand and campaign through Sent, checking where each registration stands and fixing a campaign that was sent back.

**Who needs it?**

Anyone who sends texts to US numbers, and especially platforms and agencies, because each customer is registered as its own brand and campaign and each registration has its own status.

**Do I need a Sent account to try it?**

No. `npm run demo` runs the console and a mock of Sent in one command with no key and no `.env`. For your own account you need an API key, and `npm run board` then reads it.

**Can it register a brand on my real account?**

The console never writes to a real account: a registration is filed with The Campaign Registry and cannot be taken back. The library can, when you create a client with `allowWrites: true`, and `sandbox: true` makes Sent validate the request and apply nothing.

**How do I register a brand and a campaign?**

Walk the wizard, or call `registerTenDlc`. Both check the input against the compliance catalog, then send `POST /v3/channels/sms` with `compliance.brand` and `compliance.campaign`.

**Why is my campaign in ACTION_NEEDED?**

A reviewer sent it back, or something is outstanding. The board shows the reason code with who holds it and what to do. Correct only the fields that changed with the campaign editor.

**How long does approval take?**

The registration guide says most submissions come back approved within 1 to 3 business days, and the troubleshooting guide says the registry registration typically completes within 3 to 7 business days after the compliance form is approved. The console shows both with their pages.

**How do I check a vetting score?**

The market read carries `compliance.brand.vetting`: a score from 0 to 100 and a status. Carriers read the score of an `ACTIVE` vet only. The board shows it for every brand.

**How do I register customers of a platform?**

Make a sender profile for each customer and register each with `x-profile-id`. A profile can inherit the organization's brand and campaign, or hold its own. The board lists every profile.

**What do carriers require for opt in and help messages?**

An unchecked, voluntary consent box with the program name, message frequency, cost warning, STOP and links, and three automatic replies with required elements. The validator warns when a text lacks one.

**How do I follow a registration without polling?**

Register a webhook for `channel` events, inheritable for sender profiles. `npm run setup:webhook` does it, and the activity page shows each event.

**How do I test without filing anything?**

Run the mock with `npm run mock:sent`, or pass `sandbox: true` on a write. The console itself only writes to the mock.

**How do I secure the console?**

Set `CONSOLE_PASSWORD` and `SESSION_SECRET`. Keep the key in the environment. [docs/security.md](docs/security.md) has the details.

More answers are in [docs/faq.md](docs/faq.md).

## Questions the docs answer

- [What is 10DLC and do I need it?](docs/what-is-10dlc-and-do-i-need-it.md)
- [How do I register a 10DLC brand?](docs/how-do-i-register-a-10dlc-brand.md)
- [Which brand type and use case do I pick for 10DLC?](docs/which-brand-type-and-use-case-do-i-pick-for-10dlc.md)
- [How do I add a 10DLC campaign?](docs/how-do-i-add-a-10dlc-campaign.md)
- [Why is my 10DLC campaign in ACTION_NEEDED?](docs/why-is-my-10dlc-campaign-in-action-needed.md)
- [How do I check my 10DLC vetting score?](docs/how-do-i-check-my-10dlc-vetting-score.md)
- [How do I register 10DLC campaigns for each customer of a platform?](docs/how-do-i-register-10dlc-campaigns-for-each-customer-of-a-platform.md)
- [What do carriers require for 10DLC opt in and help messages?](docs/what-do-carriers-require-for-10dlc-opt-in-and-help-messages.md)
- [How long does 10DLC approval take?](docs/how-long-does-10dlc-approval-take.md)
- [How do I test 10DLC registration without filing?](docs/how-do-i-test-10dlc-registration-without-filing.md)
- [How do I follow 10DLC status changes with webhooks or polling?](docs/how-do-i-follow-10dlc-status-changes-with-webhooks-or-polling.md)

## Contributing

Issues and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) has the setup and the guidelines, and [AGENTS.md](AGENTS.md) says how to add a test. Run `npm run check` before you open a pull request. Report a security problem as [SECURITY.md](SECURITY.md) says, not in a public issue.

## Related examples

- [multi-tenant-messaging-starter](https://github.com/sentdm-examples/multi-tenant-messaging-starter): one organization with a sender profile for each customer, the model this console reads.
- [consent-and-quiet-hours](https://github.com/sentdm-examples/consent-and-quiet-hours): opt in, opt out and quiet hours for the same messages the campaign describes.
- [webhook-receivers](https://github.com/sentdm-examples/webhook-receivers): webhook receiver starters with signature checks.

## License

MIT, held by Sent. See [LICENSE](LICENSE).
