# AGENTS.md

This repository is an open source example: US 10DLC onboarding on Sent, in TypeScript with Next.js 16 (Node 22.13 or newer). A library in `src/` checks a brand and a campaign against the compliance catalog, models the registration as a state machine and explains each status in plain words. A console in `app/` walks a person through the registration, shows where every sender profile and market stands, and corrects a campaign that came back as ACTION_NEEDED. The first screen of the README is the best summary.

## Run it

- `npm install`
- `npm run demo` runs everything offline against a local stand in for Sent (`scripts/mock-sent.ts`) with fictional businesses. It needs no account, no key and no `.env`, and it files nothing. Ctrl+C stops it.
- `npm run mock:sent` starts only the mock, on port 4710.
- `npm run board` prints the status board of the account behind `SENT_DM_API_KEY` in the terminal. It reads only.
- `npm test` runs the suite. Set `TEST_DATABASE_URL` to a throwaway Postgres database to run the store tests on Postgres too.
- `npm run typecheck`, `npm run lint`, `npm run lint:prose`, `npm run check` (all of them plus tests and `npm audit`).
- `npx tsx --test tests/<file>.test.ts` runs one test file.
- `npm run e2e` runs the browser suite in `e2e/` (Playwright, Chrome, desktop and a phone width, plus a read only console) against `npm run demo:production`. Run `npx playwright install chromium` once, and `npx playwright install firefox webkit` for `E2E_GROUP=firefox` and `E2E_GROUP=webkit` (on a Mac, Firefox starts only with `CFFIXED_USER_HOME` set to a temporary directory).

## Rules a change must keep

- A real key never files. `src/sent-client.ts` is the only file that imports `@sentdm/sentdm`, and a client it makes is read only unless it is created with `allowWrites: true`. The runtime (`src/runtime.ts`) allows writes only when `SENT_BASE_URL` is a loopback address, which is the offline mock, or when a real key runs with `CONSOLE_SANDBOX_WRITES=true`, and then the client is made with `sandbox: true` and an answer without `X-Sandbox: true` is an error. `CONSOLE_READ_ONLY=true` turns both off. A registration is filed with The Campaign Registry and cannot be taken back, so no test, no script and no example may send a write to a real account without `sandbox: true`. Writes in tests go to the mock.
- Field names, statuses, reason codes and error codes come from the Sent docs or from a real read only response, never from memory. `src/types.ts`, `src/explain.ts` and `src/facts.ts` name the page of each fact. Do not parse `reason`: the docs say its wording may improve, so code branches on `reason_code`.
- The mock (`scripts/mock-sent.ts`) must not know more about Sent than the docs say. Its control routes are listed at the top of the file. Its scripted reviewer sentences are fiction and say so.
- The route table in `src/api.ts` is the only place access is decided: each route names `public` or `protected`, a limiter and whether it writes. `tests/api.test.ts` walks the table. A new route goes into the table, never beside it.
- A webhook is read only after its signature matches over the raw bytes within five minutes (`src/webhook.ts`, `src/signature.ts`). It is recorded once under its `webhook-id`, and only a redacted copy is kept (`redactEvent`): no tax id, no address, no contact.
- Imports in `src/`, `components/` and `lib/` have no file extension, because Next.js cannot resolve `.js` specifiers to `.ts` files.
- Text a person types is shown as React text. No `dangerouslySetInnerHTML`, no `innerHTML`.
- Docs and UI text are plain sentences. `npm run lint:prose` rejects dashes, stock phrases, placeholder names and bold label bullets. A guide in `docs/` may be titled with a question on its first line.
- Use the fictional businesses of the mock (Juniper Home Services, Maple Street Dental, Harbor Bike Repair, Cedar Pet Care, Northwind Messaging) and `+1 212 555 01xx` numbers in tests, docs and screenshots.
- Never commit a real phone number, a live account or profile id, a name from a live account, or a secret. Tests that need a signing secret build it at run time, because a contiguous `whsec_` literal trips GitHub secret scanning. `git grep -n -E 'whsec_[A-Za-z0-9+/=]{8,}'` must print nothing, and a guard test enforces it.
- Deploy files: `render.yaml` is a Render Blueprint (a Docker web service and a Postgres database) and must keep passing Render's schema, `https://render.com/schema/render.yaml.json`, and `tests/deploy.test.ts`. `vercel.json` sets `"framework": "nextjs"` and has no `functions` or `services` key. The README's two deploy buttons are pinned by the same test.
- The Dockerfile keeps `chmod -R a+rX /app` after the last `COPY`, because `COPY` keeps the modes of a checkout and the app runs as `node`.
- The browser suite (`e2e/`) drives the offline demo and nothing else. A test makes the data it changes, selectors are roles, labels and test ids, waits are retrying assertions and never fixed sleeps, and the `problems` fixture fails a test on a console error or an answer of 500 or more.
- Screenshots in `docs/screenshots/` are 1280 by 800 viewports of the presentation view (`?view=present`) of `npm run demo`, under 200 KB each, and never from a real account.

## Where things are

`README.md` has the layout. `docs/architecture.md` says which file decides what and where each Sent endpoint is called, `docs/going-live.md` the path from `.env` to a board on a real key, and `docs/testing-record.md` what was run and when.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
