// The ports and the signing secret of the two apps that the browser suite starts. Each app has its own mock of Sent. The first one may write to its mock. The second one
// runs in read only mode, as an app with a real key does. The screenshots and the GIF start apps of their own on other ports.
// E2E_PORT_OFFSET moves all of them, so two runs can share one machine.
const OFFSET = Number(process.env.E2E_PORT_OFFSET ?? 0);
export const APP_PORT = 3710 + OFFSET;
export const MOCK_PORT = 4710 + OFFSET;
export const READONLY_APP_PORT = 3720 + OFFSET;
export const READONLY_MOCK_PORT = 4720 + OFFSET;
// The third console has a password, for the sign in specs.
export const PASSWORD_APP_PORT = 3730 + OFFSET;
export const PASSWORD_MOCK_PORT = 4730 + OFFSET;
export const CONSOLE_PASSWORD = 'correct horse battery';
export const SESSION_SECRET = '0123456789abcdef0123456789abcdef-e2e-suite';

// The suite signs webhooks itself, so the secret of both apps is fixed. It is built at run time from a plain phrase and is used by these two local servers only.
const PHRASE = 'a plain phrase for the end to end suite';
export const WEBHOOK_SECRET = `${'whsec'}_${Buffer.from(PHRASE, 'utf8').toString('base64')}`;

export const APP_URL = `http://127.0.0.1:${APP_PORT}`;
export const MOCK_URL = `http://127.0.0.1:${MOCK_PORT}`;
export const READONLY_APP_URL = `http://127.0.0.1:${READONLY_APP_PORT}`;
export const READONLY_MOCK_URL = `http://127.0.0.1:${READONLY_MOCK_PORT}`;
export const PASSWORD_APP_URL = `http://127.0.0.1:${PASSWORD_APP_PORT}`;

// The fictional businesses of the mock, with the sender profile id each one has there.
export const PROFILE = {
  maple: 'e0000001-0000-4000-8000-000000000000',
  juniper: 'e0000002-0000-4000-8000-000000000000',
  harbor: 'e0000003-0000-4000-8000-000000000000',
  cedar: 'e0000004-0000-4000-8000-000000000000',
  lantern: 'e0000005-0000-4000-8000-000000000000',
  birch: 'e0000006-0000-4000-8000-000000000000',
  alder: 'e0000007-0000-4000-8000-000000000000',
  fern: 'e0000008-0000-4000-8000-000000000000',
} as const;

export const FOOTER = 'Runs on a local stand in for Sent. Set SENT_DM_API_KEY to use your account.';

// The key of the mock of Sent. It opens nothing but the mock, and the browser suite uses it to read what the console showed.
export const MOCK_KEY = 'mock_key_for_offline_demo_only';
