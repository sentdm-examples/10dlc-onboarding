import { defineConfig, devices } from '@playwright/test';
import { APP_PORT, CONSOLE_PASSWORD, MOCK_PORT, PASSWORD_APP_PORT, PASSWORD_MOCK_PORT, READONLY_APP_PORT, READONLY_MOCK_PORT, SESSION_SECRET, WEBHOOK_SECRET } from './support/env';

// The suite drives the offline demo (npm run demo:production): the console and the mock of Sent, with scripted registrations, on fixed ports. A second copy of the
// console runs in read only mode, as it does with a real key, so the suite can prove that it never writes. Nothing leaves the machine. No account, no key and no phone.
//
// The mock keeps its state for the whole server, so every project runs one test at a time. Each test starts from a reset mock.
//
// Projects, for each browser family: the desktop project runs every spec except the ones named below, `readonly` runs the *.readonly.spec.ts specs against the read only
// console, and `password` runs the *.password.spec.ts specs against the console that has a password. Chrome adds `phone`, the *.phone.spec.ts specs at 390 by 844 with touch.
// E2E_GROUP picks the family: all (Chrome, the default), firefox, or webkit (desktop Safari and an iPhone 13 profile, which also runs the phone specs).

const slow = Number(process.env.E2E_SLOW ?? 0);
// E2E_TIMEOUT_FACTOR=3 triples every timeout, for a machine that is busy with other work.
const factor = Number(process.env.E2E_TIMEOUT_FACTOR ?? 1);
const GROUP = process.env.E2E_GROUP ?? 'all';
const PHONE = /\.phone\.spec\.ts/;
const READONLY = /\.readonly\.spec\.ts/;
const PASSWORD = /\.password\.spec\.ts/;
const ci = Boolean(process.env.CI);

// One build serves both servers. The second one starts after the first is up, so it never builds. Playwright starts the servers in the order listed.
const demoEnv = { DEMO_WEBHOOK_SECRET: WEBHOOK_SECRET, TRUST_PROXY: '1', DATABASE_URL: '', POSTGRES_URL: '', CONSOLE_PASSWORD: '', SESSION_SECRET: '' };
const server = (command: string, env: Record<string, string>) => ({
  command,
  cwd: '..',
  env: { ...demoEnv, ...env },
  wait: { stdout: /The demo is running\./ },
  timeout: 5 * 60_000,
  reuseExistingServer: false,
  stdout: 'pipe' as const,
  stderr: 'pipe' as const,
  gracefulShutdown: { signal: 'SIGTERM' as const, timeout: 10_000 },
});
const writer = server(process.env.E2E_SKIP_BUILD ? 'npx tsx scripts/demo.ts --production' : 'npm run demo:production', { DEMO_APP_PORT: String(APP_PORT), DEMO_MOCK_PORT: String(MOCK_PORT), DEMO_KEEP_ENV: '', CONSOLE_READ_ONLY: '' });
const keeper = server('npx tsx scripts/demo.ts --production', { DEMO_APP_PORT: String(PASSWORD_APP_PORT), DEMO_MOCK_PORT: String(PASSWORD_MOCK_PORT), DEMO_KEEP_ENV: '1', CONSOLE_READ_ONLY: '', CONSOLE_PASSWORD, SESSION_SECRET });
const reader = server('npx tsx scripts/demo.ts --production', { DEMO_APP_PORT: String(READONLY_APP_PORT), DEMO_MOCK_PORT: String(READONLY_MOCK_PORT), DEMO_KEEP_ENV: '1', CONSOLE_READ_ONLY: 'true' });

const url = (port: number) => `http://127.0.0.1:${port}`;
type Device = (typeof devices)[string];

// The desktop, read only and password projects of one browser. `own` names the specs that this browser leaves to another project.
function family(name: string, device: Device, own: RegExp[] = [PHONE]) {
  return [
    { name, use: { ...device, launchOptions: { slowMo: slow } }, testIgnore: [...own, READONLY, PASSWORD] },
    { name: name === 'chromium' ? 'readonly' : `${name}-readonly`, use: { ...device, baseURL: url(READONLY_APP_PORT), launchOptions: { slowMo: slow } }, testMatch: READONLY, dependencies: [name] },
    { name: name === 'chromium' ? 'password' : `${name}-password`, use: { ...device, baseURL: url(PASSWORD_APP_PORT), launchOptions: { slowMo: slow } }, testMatch: PASSWORD, dependencies: [name === 'chromium' ? 'readonly' : `${name}-readonly`] },
  ];
}

const phone = { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, launchOptions: { slowMo: slow } }, testMatch: PHONE, dependencies: ['password'] };

function engines() {
  if (GROUP === 'firefox') return family('firefox', devices['Desktop Firefox']);
  if (GROUP === 'webkit') return [...family('webkit', devices['Desktop Safari']), ...family('webkit-iphone', { ...devices['iPhone 13'], viewport: { width: 390, height: 844 } }, [])];
  return [];
}

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  timeout: 45_000 * factor,
  expect: { timeout: 10_000 * factor },
  fullyParallel: false,
  workers: 1,
  forbidOnly: ci,
  // The Firefox and WebKit groups do not retry: a test that fails there fails the job, so a flake cannot hide. Chrome retries once on CI.
  retries: ci && GROUP === 'all' ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: './playwright-report' }], ['json', { outputFile: './test-results/results.json' }]],
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 10_000 * factor,
    navigationTimeout: 20_000 * factor,
  },
  webServer: process.env.E2E_NO_SERVER ? undefined : [writer, reader, keeper],
  projects: GROUP === 'all' ? [...family('chromium', devices['Desktop Chrome']), phone] : engines(),
});
