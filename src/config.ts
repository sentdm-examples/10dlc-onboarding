import { ConfigError } from './errors';

// Settings come from the environment. The console has three modes, decided by the key and the API address:
//
//   unconfigured   No SENT_DM_API_KEY. The console says what to set and shows the checklist from the bundled catalog.
//   demo           SENT_BASE_URL is a loopback address, which is the offline mock of Sent. Writes are allowed, because they land in the mock.
//   live           A key for a real account. The console only reads: it never files or changes a registration. With CONSOLE_SANDBOX_WRITES=true it also sends
//                  each write with "sandbox": true, so that Sent validates it and applies nothing, and it checks that Sent says so (X-Sandbox: true).

export type Mode = 'unconfigured' | 'demo' | 'live';

export interface Config {
  mode: Mode;
  apiKey: string;
  baseUrl: string | null;
  // Add `"sandbox": true` to every write. Matters for the library: the console writes only to the mock.
  sandbox: boolean;
  // Live mode only: let the console send its writes with `"sandbox": true`. Never a write without it.
  sandboxWrites: boolean;
  webhookSecrets: string[];
  databaseUrl: string;
  consolePassword: string;
  sessionSecret: string;
  trustProxy: boolean | number | string;
  publicBaseUrl: string;
  maxProfiles: number;
  consoleName: string;
}

const MAX_NAME = 60;

export const isLoopbackUrl = (raw: string | null | undefined): boolean => {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    const host = url.hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const problems: string[] = [];
  const value = (name: string): string | undefined => {
    const raw = env[name]?.trim();
    return raw ? raw : undefined;
  };

  const apiKey = value('SENT_DM_API_KEY') ?? '';
  const baseUrl = value('SENT_BASE_URL') ?? null;
  if (baseUrl) {
    let protocol = '';
    try {
      protocol = new URL(baseUrl).protocol;
    } catch {
      // handled by the protocol check below
    }
    if (protocol !== 'http:' && protocol !== 'https:') {
      problems.push('SENT_BASE_URL must be a full address such as http://127.0.0.1:4710.');
    }
  }
  const mode: Mode = apiKey === '' ? 'unconfigured' : isLoopbackUrl(baseUrl) ? 'demo' : 'live';

  const sandboxRaw = value('SENT_SANDBOX');
  if (sandboxRaw !== undefined && sandboxRaw !== 'true' && sandboxRaw !== 'false') problems.push('SENT_SANDBOX must be true or false.');

  const sandboxWritesRaw = value('CONSOLE_SANDBOX_WRITES');
  if (sandboxWritesRaw !== undefined && sandboxWritesRaw !== 'true' && sandboxWritesRaw !== 'false') problems.push('CONSOLE_SANDBOX_WRITES must be true or false.');

  const consolePassword = value('CONSOLE_PASSWORD') ?? '';
  const sessionSecret = value('SESSION_SECRET') ?? '';
  if (consolePassword !== '' && sessionSecret.length < 32) problems.push('SESSION_SECRET must be at least 32 characters when CONSOLE_PASSWORD is set.');

  const proxyRaw = value('TRUST_PROXY') ?? '';
  const trustProxy: Config['trustProxy'] = /^\d+$/.test(proxyRaw) ? Number(proxyRaw) : proxyRaw === 'true';

  const maxProfiles = Number(value('BOARD_MAX_PROFILES') ?? 50);
  if (!Number.isInteger(maxProfiles) || maxProfiles < 1 || maxProfiles > 500) problems.push('BOARD_MAX_PROFILES must be a whole number from 1 to 500.');

  const vercel = value('VERCEL_PROJECT_PRODUCTION_URL');
  const publicBaseUrl = (value('PUBLIC_BASE_URL') ?? (vercel ? `https://${vercel}` : value('RENDER_EXTERNAL_URL')) ?? '').replace(/\/+$/, '');
  if (publicBaseUrl !== '' && !/^https?:\/\/[^\s/?#]+$/.test(publicBaseUrl)) problems.push('PUBLIC_BASE_URL must be an address such as https://onboarding.example.com, with no path.');

  const consoleName = value('CONSOLE_NAME') ?? '10DLC onboarding';
  if (consoleName.length > MAX_NAME) problems.push(`CONSOLE_NAME is longer than ${MAX_NAME} characters.`);

  if (problems.length > 0) throw new ConfigError(problems.join('\n'));

  return {
    mode,
    apiKey,
    baseUrl,
    sandbox: sandboxRaw !== 'false',
    sandboxWrites: sandboxWritesRaw === 'true',
    webhookSecrets: (value('SENT_DM_WEBHOOK_SECRET') ?? '').split(',').map((secret) => secret.trim()).filter((secret) => secret !== ''),
    databaseUrl: value('DATABASE_URL') ?? value('POSTGRES_URL') ?? '',
    consolePassword,
    sessionSecret,
    trustProxy,
    publicBaseUrl,
    maxProfiles,
    consoleName,
  };
}

// The offline mock of Sent exposes its control routes under this path of the base URL. Only a loopback address can be the mock.
export const mockControlUrl = (config: Pick<Config, 'baseUrl' | 'mode'>): string | null => (config.mode === 'demo' && config.baseUrl ? `${config.baseUrl.replace(/\/+$/, '')}/__mock` : null);
