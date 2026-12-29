import { createApiHandler } from './api';
import { type Config, loadConfig, mockControlUrl } from './config';
import { createPostgresStore } from './postgres-store';
import { createLimiter, type Limiter } from './rate-limiter';
import { createRegistrationApi, type RegistrationApi } from './sent-client';
import { createSessionCodec, type SessionCodec } from './sessions';
import { createMemoryStore, type EventStore } from './store';
import { receiveWebhook } from './webhook';

// Everything the routes share, built once per server process: the settings, the Sent client, the event store and the rate limiters. The Sent client is read only unless the
// console runs against the offline mock of Sent: a registration filed with The Campaign Registry cannot be taken back, so a real key never files from here. The one write a
// real key may make is a sandbox write, and only when CONSOLE_SANDBOX_WRITES=true: the client then adds sandbox true to every write and checks that Sent confirms it.

export interface Runtime {
  config: Config;
  // Null when no key is set.
  api: RegistrationApi | null;
  store: EventStore;
  limiters: { read: Limiter; write: Limiter; signIn: Limiter; webhook: Limiter };
  // Null when no password is set.
  sessions: SessionCodec | null;
  // The offline mock's control address, in demo mode only.
  mockControl: string | null;
  // True when the console may change a registration: against the offline mock, or with a real key in sandbox mode.
  writesAllowed: boolean;
  // True when a real key may write, and every write is a sandbox write that Sent validates and applies nothing.
  sandboxOnly: boolean;
  handle: (req: Request) => Promise<Response>;
  webhook: (req: Request) => Promise<Response>;
}

export async function createRuntime(env: NodeJS.ProcessEnv = process.env): Promise<Runtime> {
  const config = loadConfig(env);
  const readOnly = env.CONSOLE_READ_ONLY === 'true';
  const sandboxOnly = config.mode === 'live' && config.sandboxWrites && !readOnly;
  const writesAllowed = (config.mode === 'demo' && !readOnly) || sandboxOnly;
  const api = config.mode === 'unconfigured' ? null : createRegistrationApi({ apiKey: config.apiKey, baseUrl: config.baseUrl ?? undefined, allowWrites: writesAllowed, sandbox: sandboxOnly || (config.sandbox && !writesAllowed) });
  const store = config.databaseUrl ? await createPostgresStore(config.databaseUrl) : createMemoryStore();
  const limiters = { read: createLimiter(240, 60_000), write: createLimiter(30, 60_000), signIn: createLimiter(10, 10 * 60_000), webhook: createLimiter(600, 60_000) };
  const runtime: Runtime = {
    config,
    api,
    store,
    limiters,
    sessions: config.consolePassword ? createSessionCodec(config.sessionSecret) : null,
    mockControl: mockControlUrl(config),
    writesAllowed,
    sandboxOnly,
    handle: async () => new Response(null, { status: 500 }),
    webhook: (req) => receiveWebhook(req, { secrets: config.webhookSecrets, store, limiter: limiters.webhook, trustProxy: config.trustProxy }),
  };
  runtime.handle = createApiHandler(runtime);
  return runtime;
}

const KEY = Symbol.for('10dlc-onboarding.runtime');
type Holder = { [KEY]?: Promise<Runtime> };

// One runtime for the process, kept on globalThis so that a hot reload in development does not open a second pool.
export function getRuntime(): Promise<Runtime> {
  const holder = globalThis as Holder;
  holder[KEY] ||= createRuntime().catch((error: unknown) => {
    holder[KEY] = undefined;
    throw error;
  });
  return holder[KEY];
}
