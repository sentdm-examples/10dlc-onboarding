# Going live

From the offline demo to the status board on a real key, then the webhook, then a host. The console reads your account with a real key and never files anything in it.

## 1. From `.env` to the board on a real key

1. Copy `.env.example` to `.env`.
2. Create an API key in the Sent dashboard and set `SENT_DM_API_KEY` in `.env`. An organization key can read every sender profile. Leave `SENT_BASE_URL` empty: an address on a loopback host turns on the offline mock, and any other key is a real account.
3. Run `npm run board`. It prints the status board, one row for each market of the organization and of each sender profile, from read requests only.
4. Run `npm run dev` and open `http://localhost:3000`. The top bar reads "Read only". The board, the checklist, the campaign editor and the activity page all work, and the pages that would write show the request as a curl command with `sandbox` set, to copy.
5. A production server with a real key needs `CONSOLE_PASSWORD` and `SESSION_SECRET`. Without a password the console answers `503` and says so, because it would show your account to anyone who finds the address.

The mode follows from the key and the address:

| Mode | Condition | Writes |
| --- | --- | --- |
| `unconfigured` | No `SENT_DM_API_KEY` | None. The checklist works from the bundled catalog. |
| `demo` | `SENT_BASE_URL` on a loopback address | To the mock of Sent only. |
| `live` | A key and any other address | None. With `CONSOLE_SANDBOX_WRITES=true`, sandbox writes only: Sent validates each request and files nothing. |

## 2. Settings

| Variable | Meaning |
| --- | --- |
| `SENT_DM_API_KEY` | The Sent API key. With no key the console runs unconfigured. |
| `SENT_BASE_URL` | The API address. Leave it empty for Sent. A loopback address is the mock. |
| `SENT_SANDBOX` | `true` or `false`, default `true`. Whether a write carries `sandbox: true`. The console writes only to the mock, so this setting is for code of your own that reads it. |
| `SENT_DM_WEBHOOK_SECRET` | The signing secret of the webhook. Several, separated by commas, while one rotates. Until it is set, `POST /webhooks/sent` answers `503`. |
| `DATABASE_URL` | A Postgres connection string for the event store. |
| `POSTGRES_URL` | The same, under the name the Vercel integration sets. `DATABASE_URL` is read first. |
| `CONSOLE_PASSWORD` | One shared password for the console. Required with a live key in production. |
| `SESSION_SECRET` | At least 32 characters, required when a password is set. It signs the session cookie. |
| `TRUST_PROXY` | The number of proxies that append to `X-Forwarded-For`, a positive whole number. Otherwise every client counts as one address for the rate limits. |
| `PUBLIC_BASE_URL` | The public address with no path, such as `https://onboarding.example.com`. It falls back to the address Vercel or Render sets. The activity page shows the webhook address built from it. |
| `BOARD_MAX_PROFILES` | The most sender profiles the board reads, 1 to 500, default 50. |
| `CONSOLE_NAME` | The name in the top bar, at most 60 characters. |
| `CONSOLE_SANDBOX_WRITES` | `true` lets a console on a real key send the wizard's and the editor's writes with `sandbox: true`. Sent validates the request and answers, and nothing is filed. Off by default. |
| `CONSOLE_READ_ONLY` | `true` makes a demo console read only too, and keeps `CONSOLE_SANDBOX_WRITES` from taking effect. |
| `PORT` | The port of the server, 3000 by default. |

A bad value stops the server at start with a message that names it.

## 3. The webhook, second

Deploy first, because Sent needs a public https address that reaches `POST /webhooks/sent` and shows the signing secret once.

```bash
npm run setup:webhook -- https://your-host.example.com --write-env
```

`scripts/setup.ts` creates a webhook with `POST /v3/webhooks` for that address, subscribed to the `channel` event family with `is_inheritable: true`, so your sender profiles' events arrive at the same address. `--write-env` saves the secret as `SENT_DM_WEBHOOK_SECRET` in `.env`. Put the same value in the settings of your host and deploy again. The body of the request is:

```json
{
  "display_name": "10DLC status",
  "endpoint_url": "https://your-host.example.com/webhooks/sent",
  "event_types": ["channel"],
  "is_inheritable": true
}
```

This is the one call of the tooling that changes your account, and it creates a webhook, never a brand or a campaign. Check the delivery on the activity page: each event is verified, stored once and folded into where each market stands. [How do I follow 10DLC status changes with webhooks or polling?](how-do-i-follow-10dlc-status-changes-with-webhooks-or-polling.md) explains the checks.

## 4. Deploy to a host

Every host starts with the memory store, which keeps events in one process and loses them at a restart. Set `DATABASE_URL` or `POSTGRES_URL` to share events between instances and keep them over a restart. The table `channel_events` is created at start.

### Render

The button in the README reads the blueprint `render.yaml`, a Docker service with sandbox on. Render sets `RENDER_EXTERNAL_URL`, which `PUBLIC_BASE_URL` falls back on.

1. Create the service from the button.
2. Set `SENT_DM_API_KEY`, `CONSOLE_PASSWORD` and `SESSION_SECRET`. A live key needs the password in production.
3. Run `npm run setup:webhook -- https://your-service.onrender.com --write-env` from your machine, and put `SENT_DM_WEBHOOK_SECRET` into the service.
4. Add a Postgres database and set `DATABASE_URL` if more than one instance runs.

### Vercel

The console runs as a Next.js project, and `vercel.json` sets the framework and the region. Functions share no memory, so the console needs `DATABASE_URL` or `POSTGRES_URL` for shared event storage: without it, an event received by one function instance is invisible to the others. The button adds a Neon Postgres database through the Vercel integration, which sets `POSTGRES_URL`. Vercel sets `VERCEL_PROJECT_PRODUCTION_URL`, which `PUBLIC_BASE_URL` falls back on.

1. Create the project from the button, with the Neon database.
2. Set `SENT_DM_API_KEY`, `CONSOLE_PASSWORD` and `SESSION_SECRET` in Production. `CONSOLE_PASSWORD` is required for a live key in production.
3. Register the webhook for the production address of the project, not the address of one deployment, which can sit behind a Vercel sign in page that Sent cannot pass.
4. Set `SENT_DM_WEBHOOK_SECRET` and deploy again.

### Docker

The image runs the standalone Next.js server as the `node` user and checks `/healthz`. It keeps nothing on disk: events live in memory or in Postgres.

```bash
docker build -t tendlc-onboarding .
docker run --rm -p 3000:3000 --env-file .env tendlc-onboarding
```

Behind a reverse proxy, set `TRUST_PROXY` to the number of proxies and `PUBLIC_BASE_URL` to the public address. Register the webhook for that address.

## 5. Before the first real registration

The console does not file anything with a real key. When the checklist and the board are clear, file the registration in the Sent dashboard or with your own code, using `registerTenDlc` with a client made with `allowWrites: true`. Run it against the mock first, as [How do I test 10DLC registration without filing?](how-do-i-test-10dlc-registration-without-filing.md) describes, and keep `sandbox: true` until the request reads right.

## Related

- [Security](security.md)
- [Architecture](architecture.md)
- [Manual test plan](manual-test-plan.md)
- [How do I register a 10DLC brand?](how-do-i-register-a-10dlc-brand.md)
- [How long does 10DLC approval take?](how-long-does-10dlc-approval-take.md)
- [Create a webhook](https://docs.sent.dm/reference/api/webhooks/SentDmServicesEndpointsCustomerAPIv3WebhooksCreateWebhookEndpoint)
- [Webhook security](https://docs.sent.dm/start/webhooks/signature-verification)
