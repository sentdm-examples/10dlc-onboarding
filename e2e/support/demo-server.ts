import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';

const ROOT = new URL('../..', import.meta.url).pathname;

// Starts the offline demo in production mode on ports of its own, for the scripts that make the screenshots and the GIF: the mock of Sent and the console, with the
// fictional businesses on the board. An existing build in .next is reused, and a missing one is made first. The demo runs in its own process group, so stopping it
// also stops the console and the mock.
export async function startDemo(appPort: number, mockPort: number): Promise<() => void> {
  if (!existsSync(`${ROOT}.next/BUILD_ID`)) {
    const built = spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' });
    if (built.status !== 0) throw new Error('The build failed.');
  }
  const child = spawn('npx', ['tsx', 'scripts/demo.ts', '--production'], {
    cwd: ROOT,
    detached: true,
    env: { ...process.env, DEMO_APP_PORT: String(appPort), DEMO_MOCK_PORT: String(mockPort), DEMO_KEEP_ENV: '', CONSOLE_READ_ONLY: '', DATABASE_URL: '', POSTGRES_URL: '', CONSOLE_PASSWORD: '', SESSION_SECRET: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const stop = () => {
    try {
      process.kill(-(child.pid ?? 0), 'SIGTERM');
    } catch {
      // The demo has stopped already.
    }
  };
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('The demo did not start in 90 seconds.')), 90_000);
      child.stdout.on('data', (chunk: Buffer) => {
        if (chunk.toString().includes('The demo is running.')) {
          clearTimeout(timer);
          resolve();
        }
      });
      child.on('exit', (code) => reject(new Error(`The demo stopped with code ${code}.`)));
    });
  } catch (error) {
    stop();
    throw error;
  }
  return stop;
}
