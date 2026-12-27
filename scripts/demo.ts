import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { MOCK_API_KEY, type RunningMock, startMock } from './mock-sent';

// The whole thing offline: the mock of Sent and the console in one command. It needs no account, no key and no .env, and it sends nothing.
//   npm run demo               the console in development mode (compiles pages as you open them)
//   npm run demo:production    builds first, then runs the production server (the browser suite uses this)
//   DEMO_APP_PORT, DEMO_MOCK_PORT   fixed ports, default 3000 and 4710 (the next free port when taken)
//   DEMO_TICK_MS               move every review one step on its own, this often (off by default)
// The mock posts its signed channel events to the console's webhook, so the activity page fills as you move a review along.

const free = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(false));
    probe.listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
  });

async function pick(preferred: number, taken: number[]): Promise<number> {
  for (let port = preferred; port < preferred + 50; port++) if (!taken.includes(port) && (await free(port))) return port;
  throw new Error(`No free port from ${preferred} to ${preferred + 49}.`);
}

const production = process.argv.includes('--production');
const appPort = await pick(Number(process.env.DEMO_APP_PORT ?? process.env.PORT ?? 3000), []);
const mockPort = await pick(Number(process.env.DEMO_MOCK_PORT ?? 4710), [appPort]);
// A signing secret for this run only. It is built from random bytes at start, so it is not in the tree. The browser suite sets DEMO_WEBHOOK_SECRET to sign its own deliveries.
const secret = process.env.DEMO_WEBHOOK_SECRET ?? `${'whsec'}_${randomBytes(24).toString('base64')}`;

const mock: RunningMock = await startMock({
  port: mockPort,
  webhook: { url: `http://127.0.0.1:${appPort}/webhooks/sent`, secret },
  tickMs: process.env.DEMO_TICK_MS ? Number(process.env.DEMO_TICK_MS) : undefined,
});

const env = {
  ...process.env,
  PORT: String(appPort),
  HOSTNAME: '127.0.0.1',
  SENT_DM_API_KEY: MOCK_API_KEY,
  SENT_BASE_URL: mock.url,
  SENT_DM_WEBHOOK_SECRET: secret,
  SENT_SANDBOX: 'false',
  NEXT_TELEMETRY_DISABLED: '1',
  PUBLIC_BASE_URL: `http://127.0.0.1:${appPort}`,
};
// A demo never reads a real database or a real password, whatever the shell has.
for (const name of ['DATABASE_URL', 'POSTGRES_URL', 'CONSOLE_PASSWORD', 'SESSION_SECRET', 'CONSOLE_READ_ONLY'] as const) {
  if (!process.env.DEMO_KEEP_ENV) delete (env as Record<string, string | undefined>)[name];
}

const command = production ? ['next', 'start', '-p', String(appPort), '-H', '127.0.0.1'] : ['next', 'dev', '-p', String(appPort), '-H', '127.0.0.1'];
const child: ChildProcess = spawn('npx', command, { env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
child.stdout?.on('data', (chunk: Buffer) => process.stdout.write(chunk));
child.stderr?.on('data', (chunk: Buffer) => process.stderr.write(chunk));

let stopping = false;
async function stop(code: number): Promise<never> {
  if (stopping) process.exit(code);
  stopping = true;
  try {
    if (child.pid) process.kill(-child.pid, 'SIGTERM');
  } catch {
    // The server already ended.
  }
  await mock.close().catch(() => undefined);
  process.exit(code);
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => void stop(0));
child.on('exit', (code) => void stop(code ?? 1));

// Wait until the console answers, then print where it is.
const base = `http://127.0.0.1:${appPort}`;
for (let attempt = 0; attempt < 240; attempt++) {
  try {
    if ((await fetch(`${base}/healthz`)).ok) break;
  } catch {
    // Not up yet.
  }
  await sleep(500);
}
// Warm the pages and the API, so the first click is not the first compile.
if (!production) await Promise.all(['/', '/onboard', '/checklist', '/campaigns', '/activity', '/api/board'].map((path) => fetch(`${base}${path}`).catch(() => undefined)));

console.log(`
The demo is running.
  Console       ${base}   (add ?view=present for the business view)
  Mock of Sent  ${mock.url}   (key ${MOCK_API_KEY})
Nine fictional businesses are on the status board, from live to declined. Open Register to file a new one, then move its review one step at a time from the review simulator.
Ctrl+C stops everything.
`);
