import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, type Page } from '@playwright/test';
import { startDemo } from './support/demo-server';

// npm run demo:gif records docs/demo.gif: a walk of about 28 seconds through the presentation view of the console (?view=present), in Chromium. Nothing leaves the
// machine and no secret is used: the console runs against the mock of Sent and the businesses are fictional. No caption is added to the page, so the recording shows the
// page as it is.
//
// The walk: the board with the rows that are in review and waiting for a correction, the wizard for Birch Law Office filled from ?sample=1 through to the review, the filing, the
// review moving on (the mock is advanced between pauses, as Sent would answer over days) until the row reads Live, and the correction of the campaign of Harbor Bike Repair.
//
// It needs ffmpeg. The video is turned into a GIF with the palette method (palettegen, then paletteuse), and the file is kept under 2 MB.
const APP_PORT = 3412;
const MOCK_PORT = 4412;
const OUTPUT = new URL('../docs/demo.gif', import.meta.url).pathname;
const MAX_BYTES = 2_000_000;
// The default of 0.8 makes the walk about 28 seconds. DEMO_PACE=1 is slower, for a talk. The page jumps to each place and does not scroll smoothly, which keeps the GIF small.
const PACE = Number(process.env.DEMO_PACE ?? 0.8);
const BIRCH = 'e0000006-0000-4000-8000-000000000000';
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms * PACE));

const scrollTo = (page: Page, y: number) => page.evaluate((top) => window.scrollTo({ top, behavior: 'instant' }), y);
const row = (page: Page, owner: string) => page.getByTestId('board-row').filter({ has: page.getByRole('heading', { name: owner, exact: true }) });

async function walk(page: Page) {
  // The board, with the rows that are in review and waiting for a correction.
  await page.goto('/?view=present');
  await expect(page.getByTestId('board-row')).toHaveCount(10);
  await pause(1800);
  await scrollTo(page, 330);
  await pause(2200);
  await scrollTo(page, 0);
  await pause(600);

  // The wizard for Birch Law Office, filled with the sample business, step by step.
  await page.goto('/onboard?sample=1&view=present');
  await expect(page.getByTestId('owner')).toHaveValue(BIRCH);
  await pause(1500);
  const next = page.getByRole('button', { name: 'Next', exact: true });
  for (let step = 0; step < 5; step++) {
    await next.click();
    await pause(step === 2 ? 1100 : 800);
  }
  await expect(page.getByTestId('no-errors')).toBeVisible();
  await pause(1200);
  await page.getByRole('heading', { name: 'What Sent would refuse' }).evaluate((heading) => window.scrollTo({ top: heading.getBoundingClientRect().top + window.scrollY - 90, behavior: 'instant' }));
  await pause(1400);
  await page.getByTestId('submit').evaluate((button) => window.scrollTo({ top: button.getBoundingClientRect().top + window.scrollY - 400, behavior: 'instant' }));
  await pause(700);
  await page.getByTestId('submit').click();
  await expect(page.getByTestId('result')).toBeVisible();
  await pause(1800);

  // The board, where the row is in review. The mock is advanced between pauses, and the row moves.
  await page.getByRole('link', { name: 'See the status board' }).click();
  await expect(row(page, 'Birch Law Office').getByTestId('stage')).toHaveText('In review');
  await pause(1600);
  for (const stage of ['Getting a number', 'Live']) {
    await page.request.post('/api/mock/advance', { data: { profileId: BIRCH } });
    await page.getByRole('button', { name: 'Refresh' }).click();
    await expect(row(page, 'Birch Law Office').getByTestId('stage')).toHaveText(stage);
    await pause(1700);
  }

  // The campaign that was sent back: Harbor Bike Repair.
  await scrollTo(page, 300);
  await pause(800);
  await row(page, 'Harbor Bike Repair').getByRole('link', { name: 'Fix the campaign' }).click();
  await expect(page.getByTestId('reason')).toBeVisible();
  await pause(2200);
  const flow = page.getByLabel('How people opt in');
  await flow.evaluate((field) => field.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await pause(900);
  await flow.click();
  await page.keyboard.press('ControlOrMeta+End');
  await flow.pressSequentially(' The opt in box is on the repair booking page at harbor-bike-repair.example.com and it starts unchecked.', { delay: 16 });
  await expect(page.getByTestId('changes')).toHaveText('Only these fields are sent: message_flow.');
  await pause(500);
  await page.locator('#send-title').evaluate((heading) => window.scrollTo({ top: heading.getBoundingClientRect().top + window.scrollY - 90, behavior: 'instant' }));
  await pause(1800);
  await page.getByTestId('save').click();
  await expect(page.getByTestId('saved')).toBeVisible();
  await pause(3200);
}

async function main() {
  if (spawnSync('ffmpeg', ['-version']).status !== 0) throw new Error('ffmpeg is needed to make the GIF.');
  const dir = mkdtempSync(join(tmpdir(), 'demo-gif-'));
  const stop = await startDemo(APP_PORT, MOCK_PORT);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, baseURL: `http://127.0.0.1:${APP_PORT}`, recordVideo: { dir, size: { width: 1280, height: 800 } } });
    const page = await context.newPage();
    await walk(page);
    await context.close();
    const video = readdirSync(dir).find((name) => name.endsWith('.webm'));
    if (!video) throw new Error('No video was recorded.');
    const palette = join(dir, 'palette.png');
    // Try narrower and slower settings until the file fits.
    for (const [width, fps, colors] of [[960, 8, 64], [800, 8, 64], [800, 6, 48], [800, 5, 32]] as const) {
      const filters = `fps=${fps},scale=${width}:-1:flags=lanczos`;
      spawnSync('ffmpeg', ['-y', '-i', join(dir, video), '-vf', `${filters},palettegen=max_colors=${colors}:stats_mode=diff`, palette], { stdio: 'ignore' });
      spawnSync('ffmpeg', ['-y', '-i', join(dir, video), '-i', palette, '-lavfi', `${filters} [x]; [x][1:v] paletteuse=dither=none:diff_mode=rectangle`, OUTPUT], { stdio: 'ignore' });
      const size = existsSync(OUTPUT) ? statSync(OUTPUT).size : 0;
      console.log(`${width} pixels, ${fps} frames a second: ${(size / 1024 / 1024).toFixed(2)} MB`);
      if (size > 0 && size <= MAX_BYTES) break;
    }
  } finally {
    await browser.close();
    stop();
    rmSync(dir, { recursive: true, force: true });
  }
}

await main();
