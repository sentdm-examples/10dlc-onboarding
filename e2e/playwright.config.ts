import { defineConfig, devices } from '@playwright/test';
import { APP_PORT, MOCK_PORT, READONLY_APP_PORT, READONLY_MOCK_PORT, WEBHOOK_SECRET } from './support/env';

// The suite drives the offline demo (npm run demo:production): the console and the mock of Sent, with scripted registrations, on fixed ports. A second copy of the
// console runs in read only mode, as it does with a real key, so the suite can prove that it never writes. Nothing leaves the machine. No account, no key and no phone.
//
// The mock keeps its state for the whole server, so every project runs one test at a time. Each test starts from a reset mock.
//
// Projects:
//   chromium    Desktop Chrome, every spec except the ones named below.
//   readonly    Desktop Chrome against the read only console, for the specs named *.readonly.spec.ts.
//   phone       Chrome at 390 by 844 with touch, for the specs named *.phone.spec.ts.
//   firefox, webkit, webkit-iphone   the smoke subset (*.smoke.spec.ts), only with E2E_GROUP=engines. That group needs the first console only.

const slow = Number(process.env.E2E_SLOW ?? 0);
// E2E_TIMEOUT_FACTOR=3 triples every timeout, for a machine that is busy with other work.
const factor = Number(process.env.E2E_TIMEOUT_FACTOR ?? 1);
const GROUP = process.env.E2E_GROUP ?? 'all';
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
const reader = server('npx tsx scripts/demo.ts --production', { DEMO_APP_PORT: String(READONLY_APP_PORT), DEMO_MOCK_PORT: String(READONLY_MOCK_PORT), DEMO_KEEP_ENV: '1', CONSOLE_READ_ONLY: 'true' });

export default defineConfig({
  testDir: './tests',
  outputDir: './test-results',
  timeout: 45_000 * factor,
  expect: { timeout: 10_000 * factor },
  fullyParallel: false,
  workers: 1,
  forbidOnly: ci,
  // The engines group does not retry: a test that fails there fails the job, so a flake cannot hide. Chrome retries once on CI.
  retries: ci && GROUP !== 'engines' ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: './playwright-report' }], ['json', { outputFile: './test-results/results.json' }]],
  use: {
    baseURL: `http://127.0.0.1:${APP_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
    actionTimeout: 10_000 * factor,
    navigationTimeout: 20_000 * factor,
  },
  webServer: process.env.E2E_NO_SERVER ? undefined : GROUP === 'engines' ? [writer] : [writer, reader],
  projects:
    GROUP === 'engines'
      ? [
          { name: 'firefox', use: { ...devices['Desktop Firefox'], launchOptions: { slowMo: slow } }, testMatch: /\.smoke\.spec\.ts/ },
          { name: 'webkit', use: { ...devices['Desktop Safari'], launchOptions: { slowMo: slow } }, testMatch: /\.smoke\.spec\.ts/ },
          { name: 'webkit-iphone', use: { ...devices['iPhone 13'], launchOptions: { slowMo: slow } }, testMatch: /\.smoke\.spec\.ts/ },
        ]
      : [
          { name: 'chromium', use: { ...devices['Desktop Chrome'], launchOptions: { slowMo: slow } }, testIgnore: [/\.phone\.spec\.ts/, /\.smoke\.spec\.ts/, /\.readonly\.spec\.ts/] },
          { name: 'readonly', use: { ...devices['Desktop Chrome'], baseURL: `http://127.0.0.1:${READONLY_APP_PORT}`, launchOptions: { slowMo: slow } }, testMatch: /\.readonly\.spec\.ts/, dependencies: ['chromium'] },
          { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 }, launchOptions: { slowMo: slow } }, testMatch: /\.phone\.spec\.ts/, dependencies: ['readonly'] },
        ],
});
