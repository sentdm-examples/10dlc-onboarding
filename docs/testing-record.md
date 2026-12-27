# Testing record

What was run, when, and with what result. Dates and counts live here and nowhere else in the repository.

## Read only checks against a real account (2026-12-27)

These were GET requests only, made with the organization key of the Sent account used for the other examples of this organization. Nothing was created, changed or deleted: no brand, no campaign, no sender profile, no webhook, no message. The webhook list held 7 webhooks before and after.

1. `GET /v3/channels/sms/US/compliance`, `GET /v3/channels/sms/GB/compliance`, `GET /v3/channels/sms/CA/compliance` and `GET /v3/channels/sms/IN/compliance`. The US `TEN_DLC` entry lists `brand` and `campaign` as objects with their member fields, `documents` as an empty list, `fees` empty and `eta` null. These two answers, cut down to one sender type each, are bundled in `src/catalog-fixtures.ts` (the real answer for the US, and for GB the `ALPHANUMERIC` entry). GB `ALPHANUMERIC` lists its documents with `key`, `name`, `description`, `required`, `accepted_formats` and `has_template`, and an `eta` of 10 days.
2. `GET /v3/channels` and `GET /v3/channels/sms`. A market that Sent is still setting up has `number_type: null`, `status: PROVISIONING` and `reason_code: CHANNEL_011`. The US `TEN_DLC` market of the organization was `ACTIVE` with one active number and no `reason_code`. Its `compliance.brand` had no `id` and no `vetting`, and its `compliance.campaigns` was an empty list.
3. `GET /v3/channels/sms/US/TEN_DLC` and `GET /v3/channels/sms/US/TEN_DLC/campaigns`, with and without `x-profile-id`. A campaign carries `id`, `status`, `inherit`, `description`, `message_flow`, `use_cases`, the three messages, the three keyword lists, the two links and `volume` as a string, the keys that `src/types.ts` names.
4. `GET /v3/sender-profiles?page=1&page_size=20`. 27 profiles, `data.sender_profiles` and `data.pagination` with `has_more`. Each profile carries `channels.sms` as a list and `compliance.brand` and `compliance.campaigns`. One profile had a brand with `id` and `vetting: null`.
5. A list read and the single read of the same market can disagree. For one profile the list said `PENDING_REVIEW` with `CHANNEL_009` and "Compliance requirements have not been checked", and the single read said `ACTION_NEEDED` with `CHANNEL_001` and named the outstanding field. This is why `buildBoard` reads each market that is not `ACTIVE` on its own path.
6. `npm run board` with only `SENT_DM_API_KEY` set printed 57 markets for 27 sender profiles in about 5 seconds, reading with `GET` requests only, and the client it uses cannot write.

The Sent docs pages behind each field, status and error are listed in the comments of `src/types.ts`, `src/explain.ts`, `src/facts.ts` and `src/lifecycle.ts`. Nothing about a registration was filed, so the live behavior of `POST /v3/channels/sms`, `POST .../campaigns` and `PATCH .../campaigns/{id}` was not exercised: those requests are shaped from the docs and run against the offline mock.

## Unit and integration tests (2026-12-27)

`npm test`: 895 tests, 895 passed, 0 failed, in about 6 seconds. They cover the validation rules against the bundled US catalog, the state machine, the explanations, the request builders, the write guard (a read only client sends no write, a write with `sandbox: true` changes nothing), the three scripted lifecycles of the mock end to end through the library, signed `channel` webhooks from the mock verified by `verifyWebhook`, idempotency replays, the route table of the console API (sign in, origin check, rate limits, write routes refused when writes are not allowed), the stores, and the guard tests over the tree (no secret, no real number, no other product name). The Postgres store tests ran against a local Postgres database, 19 of 19 passed, and CI runs them against a Postgres service.

`npm run check` (typecheck, Biome lint, prose lint, tests, `npm audit --audit-level=high`) passed with 0 vulnerabilities.

## Browser suite (2026-12-27)

`npm run e2e` against `npm run demo:production`, Chrome, no retries: 58 tests, 58 passed (50 `chromium`, 5 `readonly`, 3 `phone`). Every page and wizard step passed axe with the WCAG 2.0, 2.1 and 2.2 A and AA rules and the best practice rules, none switched off, at 1280 and at 390 pixels. This is an automated scan, not a session with a screen reader.

`E2E_GROUP=engines`: WebKit and WebKit with an iPhone 13 profile passed 5 of 5 smoke tests each. Firefox could not start on the machine used for this run (the browser exits with "Could not find profile folder" before Playwright can use it, also outside Playwright), so its result is the one of the CI job `e2e (firefox and webkit smoke)`.

## Render blueprint (2026-12-27)

`render.yaml` was validated against Render's published schema, `https://render.com/schema/render.yaml.json`, with Ajv (draft 2020-12): valid, 0 errors. `tests/deploy.test.ts` pins the same file.

## Media

The five screenshots in `docs/screenshots/` and `docs/demo.gif` come from `npm run screenshots` and `npm run demo:gif` against the offline demo with fictional businesses. The screenshots are 1280 by 800 viewports under 70 KB each. The GIF is 800 by 500, 29.2 seconds, 1.81 MB.

## What the mock models

The mock follows the shapes of the Sent docs and of the reads above: envelope, `data.sender_profiles`, `compliance.brand.vetting`, `compliance.campaigns` with a status for each campaign, market `status` with `reason_code`, the sandbox flag, `Idempotency-Key` replay with `Idempotent-Replayed`, and `CONFLICT_017`, `CONFLICT_020`, `CONFLICT_005`, `RESOURCE_007` and `RESOURCE_010`. The reviewer sentences in `reason` are scripted. Sent's real wording differs, which is why the code branches on `reason_code`.

## CI on the pull request (2026-12-27)

`build` (typecheck, lint, prose lint, tests with the memory store and with Postgres, audit, build), `e2e (chrome)` (58 of 58), `docker (amd64)`, `e2e (firefox and webkit smoke)` (Firefox, WebKit and WebKit with an iPhone 13 profile, 5 of 5 each), `fresh-clone`, `CodeQL` and `Dependency review` all passed, and code scanning had 0 open alerts. The first run found a checkbox smaller than the 24 pixel target size at 390 pixels, four CodeQL findings (a weak password hash, a regular expression with polynomial cost, and a link built from the address) and a log file that the guard tests saw. Each was fixed in the next commits and the run above is the one after the fixes.
