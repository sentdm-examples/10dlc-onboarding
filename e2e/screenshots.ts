import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { startDemo } from './support/demo-server';

// npm run screenshots writes docs/screenshots/*.png from the presentation view of the console (?view=present), with its fictional data. The mock of Sent stands in
// for Sent. Every image is the 1280 by 800 viewport and never a full page, so the images in the README grid have one size. Each is re-encoded to an 8 bit palette PNG
// with ffmpeg, so that none is over 200 KB.
//
// It needs ffmpeg. It starts its own demo on port 3411 and reuses the build in .next.
const APP_PORT = 3411;
const MOCK_PORT = 4411;
const OUT = new URL('../docs/screenshots/', import.meta.url).pathname;
const LIMIT = 200 * 1024;
const BIRCH = 'e0000006-0000-4000-8000-000000000000';
const HARBOR = 'e0000003-0000-4000-8000-000000000000';

// Palette quantization: palettegen builds the best palette for the image and paletteuse maps it, with fewer colours until the file fits.
function shrink(source: string, target: string): number {
  for (const colors of [256, 192, 128, 96, 64, 48]) {
    const filter = `split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=full[p];[b][p]paletteuse=dither=none`;
    const done = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', source, '-filter_complex', filter, '-frames:v', '1', target]);
    if (done.status !== 0) throw new Error(`ffmpeg failed: ${done.stderr.toString()}`);
    if (statSync(target).size <= LIMIT) return colors;
  }
  throw new Error(`${target} is over ${LIMIT} bytes with 48 colours.`);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.locator('footer.foot p').filter({ hasText: 'Runs on a local stand in for Sent' }).waitFor();
}

// The board is longer than one window, so the page is shown at a smaller scale to get every stage in one image.
const zoom = (page: Page, factor: number) => page.evaluate((value) => document.documentElement.style.setProperty('zoom', String(value)), factor);

async function main() {
  if (spawnSync('ffmpeg', ['-version']).status !== 0) throw new Error('ffmpeg is needed to make the screenshots.');
  mkdirSync(OUT, { recursive: true });
  const work = mkdtempSync(join(tmpdir(), 'shots-'));
  const stop = await startDemo(APP_PORT, MOCK_PORT);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, baseURL: `http://127.0.0.1:${APP_PORT}`, deviceScaleFactor: 1, reducedMotion: 'reduce' });
    const page = await context.newPage();
    const shot = async (name: string) => {
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      const raw = join(work, `${name}.png`);
      await page.screenshot({ path: raw });
      const target = join(work, `${name}.small.png`);
      const colors = shrink(raw, target);
      renameSync(target, `${OUT}${name}.png`);
      console.log(`${name}.png: ${(statSync(`${OUT}${name}.png`).size / 1024).toFixed(0)} KB, ${colors} colours`);
    };

    await open(page, '/?view=present');
    await page.getByTestId('board-row').nth(9).waitFor();
    await zoom(page, 0.7);
    await shot('board');

    await open(page, '/onboard?sample=1&view=present');
    await page.waitForFunction((id) => (document.querySelector('[data-testid="owner"]') as HTMLSelectElement | null)?.value === id, BIRCH);
    await page.getByLabel('Legal business name').waitFor();
    await shot('wizard-identity');

    await page.getByRole('navigation', { name: 'Steps' }).getByRole('button', { name: 'Review', exact: true }).click();
    await page.getByTestId('no-errors').waitFor();
    await page.getByRole('heading', { name: 'What Sent would refuse' }).evaluate((heading) => {
      const top = heading.getBoundingClientRect().top + window.scrollY;
      window.scrollTo(0, top - 150);
    });
    await shot('wizard-review');

    const id = await (await page.request.get(`/api/market?profile=${HARBOR}`)).json().then((body: { campaigns: { id: string }[] }) => body.campaigns[0]?.id);
    await open(page, `/campaigns?profile=${HARBOR}&campaign=${id}&view=present`);
    await page.getByTestId('editor').waitFor();
    await page.getByLabel('How people opt in').fill('Customers opt in on harbor-bike-repair.example.com by ticking an optional box on the repair booking page. The box is unchecked by default. Consent is not a condition of purchase.');
    await page.getByTestId('changes').waitFor();
    // The page is long. The image shows the end of it: the one field that changed, and the request that sends only that field.
    await page.locator('#send-title').evaluate((heading) => window.scrollTo(0, heading.getBoundingClientRect().top + window.scrollY - 90));
    await shot('campaign-fix');

    await open(page, '/checklist?view=present');
    await page.getByTestId('progress').waitFor();
    await page.getByRole('checkbox', { name: /^Legal name required/ }).check();
    await page.getByRole('checkbox', { name: /^Tax id required/ }).check();
    await page.getByRole('checkbox', { name: /^Tax id type required/ }).check();
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot('checklist');
  } finally {
    await browser.close();
    stop();
    rmSync(work, { recursive: true, force: true });
  }
}

await main();
