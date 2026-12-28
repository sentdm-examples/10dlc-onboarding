import { randomInt } from 'node:crypto';
import { expect, type Page, test as base } from '@playwright/test';
import { FOOTER, MOCK_URL, READONLY_APP_PORT, READONLY_MOCK_URL } from './env';

// Every test gets a console that starts from a reset mock, and a check that the page stayed healthy: no console error, no uncaught error and no 5xx answer.
//
// A 4xx answer is a normal result in several tests (a refused registration, a foreign origin, a bad signature) and the browser logs it as a console error
// that starts with "Failed to load resource". Those lines are skipped. A 5xx answer is caught on its own, by the response check.
const NETWORK_NOISE = /^Failed to load resource/;

// The console counts requests for each client address, and with TRUST_PROXY=1 it reads the address from X-Forwarded-For. Each test uses an address of its own, so the
// rate limits of one test never reach another.
const address = (): string => `10.${randomInt(1, 255)}.${randomInt(1, 255)}.${randomInt(1, 255)}`;

export const test = base.extend<{ demo: Demo; problems: string[] }>({
  // biome-ignore lint/correctness/noEmptyPattern: Playwright reads the fixtures a function needs from an object pattern, and this one needs none.
  extraHTTPHeaders: async ({}, use) => {
    await use({ 'x-forwarded-for': address() });
  },
  problems: [
    async ({ page }, use) => {
      const found: string[] = [];
      page.on('console', (message) => {
        if (message.type() === 'error' && !NETWORK_NOISE.test(message.text())) found.push(`console error: ${message.text()}`);
      });
      page.on('pageerror', (error) => found.push(`uncaught error: ${error.message}`));
      page.on('response', (response) => {
        if (response.status() >= 500) found.push(`${response.status()} from ${response.url()}`);
      });
      await use(found);
      expect(found, 'console errors, uncaught errors and 5xx answers').toEqual([]);
    },
    { auto: true },
  ],
  demo: [
    async ({ page, baseURL }, use) => {
      const demo = new Demo(page, baseURL ?? '');
      // The read only console cannot reset anything, and nothing in it changes.
      if (!demo.readOnly) await demo.reset();
      await use(demo);
    },
    { auto: true },
  ],
});

export class Demo {
  constructor(
    readonly page: Page,
    readonly baseURL: string,
  ) {}

  get readOnly(): boolean {
    return this.baseURL.includes(`:${READONLY_APP_PORT}`);
  }

  // The mock of this console. The control routes of the mock need no key.
  get mock(): string {
    return this.readOnly ? READONLY_MOCK_URL : MOCK_URL;
  }

  // Back to the seeded businesses. It goes through the console, which also clears its five second read cache.
  async reset() {
    const answer = await this.page.request.post('/api/mock/reset', { data: {} });
    expect(answer.status()).toBe(200);
  }

  // Opens a page and waits until it has loaded its session, so a field is not filled before the page is ready for it.
  async open(path: string) {
    await this.page.goto(path);
    await expect(this.page.locator('footer.foot p')).not.toHaveText('');
  }

  async advance(profileId: string | null, times = 1) {
    for (let i = 0; i < times; i++) {
      const answer = await this.page.request.post('/api/mock/advance', { data: profileId ? { profileId } : {} });
      expect(answer.status()).toBe(200);
    }
  }

  async scenario(profileId: string | null, scenario: 'approved' | 'action-needed' | 'declined') {
    const answer = await this.page.request.post('/api/mock/scenario', { data: { profileId: profileId ?? undefined, scenario } });
    expect(answer.status()).toBe(200);
  }

  // The requests the mock received from the console, oldest first.
  async mockRequests(): Promise<{ method: string; path: string; sandbox: boolean; body: unknown; status: number; profileId: string | null }[]> {
    const answer = await this.page.request.get(`${this.mock}/__mock/requests`);
    return (await answer.json()) as never;
  }

  // One row of the board, by the name of the business.
  row(owner: string) {
    return this.page.getByTestId('board-row').filter({ has: this.page.getByRole('heading', { name: owner, exact: true }) });
  }
}

export const PRESENT = '?view=present';
export { expect, FOOTER };
