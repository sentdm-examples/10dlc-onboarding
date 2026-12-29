# Contributing

## Setup

1. Install Node 22.13 or newer.
2. Run `npm install`.
3. To try the console without a `.env` file or a Sent account, run `npm run demo`. It starts an offline stand in for Sent and the console with fictional businesses at every stage of the registration. Nothing is filed. Ctrl+C stops it.
4. To read your own account, copy `.env.example` to `.env` and set `SENT_DM_API_KEY`. `npm run board` prints the status board in the terminal and `npm run dev` starts the console. Both only read.

## Checks

Run `npm run check` before opening a pull request. It runs the typecheck for the app, the scripts, the tests and the browser suite, the Biome lint, the prose check, `npm test` and `npm audit`. CI runs the same steps, runs the tests a second time on Postgres, builds the app and the Docker image, and runs the browser suite.

`npm test` runs the tests in `tests/` against the offline mock, so it never calls the Sent API. To run one file, use `npx tsx --test tests/<file>.test.ts`. Set `TEST_DATABASE_URL` to a throwaway Postgres database to run the store tests on Postgres too.

The browser suite is separate: `npm run e2e` (after `npx playwright install chromium`) builds the app, starts the offline demo and drives it with Playwright. It is not part of `npm run check`, because it takes a few minutes. Run it when you change a page, a component, the API or the mock, and add a test under `e2e/tests/` for a change in what a person sees. `AGENTS.md` has the rules for the tests.

The prose check (`npm run lint:prose`) fails on dashes, stock marketing words, "not just X but Y" phrasing, placeholder names and bold label bullets. It is a local pattern check, not an AI detector. Add `lint-prose: ignore` to a line that has to stay as it is.

## Changing what the code sends to or reads from Sent

Take field names, statuses, reason codes and error codes from Sent's docs or from a read only response, and add the exact request body to a test. All Sent requests go through `src/sent-client.ts`. If the mock (`scripts/mock-sent.ts`) needs the same change, keep it to what the docs say: the mock must not know more about Sent than the docs do.

Nothing in this repository may file a registration in a real account. A registration is filed with The Campaign Registry and cannot be taken back. The client is read only unless it is created with `allowWrites: true`, and the console allows writes only against the mock, or against a real account with `CONSOLE_SANDBOX_WRITES=true`, where every write carries `sandbox: true`.

## Sample data

Use the fictional businesses of the mock and `+1 212 555 01xx` style phone numbers in tests, docs and screenshots. Never commit a real key, number, profile id, account name or address. A test that needs a webhook signing secret builds it at run time.

## Screenshots

Take them with `npm run screenshots`, never from a real account. Each one is a 1280 by 800 viewport of the presentation view and under 200 KB. `AGENTS.md` has the full rule.

## Pull requests

- Make one change per pull request.
- Explain why the change is needed, not only what it does.
- Keep the existing style: strict TypeScript, single quotes, no comments unless they record a decision, and plain wording in docs and UI text.

## Reporting security issues

Open a private security advisory on GitHub. Do not file a public issue that contains credentials, tax ids or phone numbers.
