import type { Page } from '@playwright/test';
import { PROFILE } from './env';

// The id of the first campaign of a business, read through the console.
export async function campaignId(page: Page, owner: keyof typeof PROFILE | null): Promise<string> {
  const answer = await page.request.get(`/api/market${owner ? `?profile=${PROFILE[owner]}` : ''}`);
  const body = (await answer.json()) as { campaigns: { id: string }[] };
  const first = body.campaigns[0];
  if (!first) throw new Error(`No campaign for ${owner ?? 'the organization'}.`);
  return first.id;
}
