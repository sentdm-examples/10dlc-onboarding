import { expect, f, goStep, reset, STEP, test } from '../support/qa';

type Case = { step: string; label: string; value: string; message: RegExp | string; kind?: 'error' | 'warning'; fix?: string | RegExp };
const long = (n: number) => 'a'.repeat(n);

// Hand written from the compliance catalog and the registration guide, not from the code.
const brand: Case[] = [
  { step: STEP.identity, label: 'Legal business name', value: '', message: 'The legal name is missing.', fix: 'Fill in the legal name.' },
  { step: STEP.identity, label: 'Legal business name', value: long(101), message: 'The legal name has 101 characters and may have at most 100.', fix: 'Shorten the legal name to 100 characters or fewer.' },
  { step: STEP.identity, label: 'Tax ID', value: '', message: 'The tax id is missing.' },
  { step: STEP.identity, label: 'Tax ID', value: '1', message: 'The tax id has 1 characters and needs at least 2.', fix: 'Write at least 2 characters in the tax id.' },
  { step: STEP.identity, label: 'Tax ID', value: long(51), message: 'The tax id has 51 characters and may have at most 50.' },
  { step: STEP.identity, label: 'Tax ID', value: '12#3456789', message: 'The tax id is not in the format Sent accepts.' },
  { step: STEP.identity, label: 'Tax ID', value: '12-345678', message: 'A US EIN has nine digits.', kind: 'warning', fix: 'Check the number against your IRS letter. Write it as 12-3456789.' },
  { step: STEP.identity, label: 'Tax ID type', value: '', message: 'The tax id type is missing.' },
  { step: STEP.identity, label: 'Street address', value: '', message: 'The street is missing.' },
  { step: STEP.identity, label: 'Street address', value: long(101), message: 'The street has 101 characters and may have at most 100.' },
  { step: STEP.identity, label: 'City', value: '', message: 'The city is missing.' },
  { step: STEP.identity, label: 'City', value: long(101), message: 'The city has 101 characters and may have at most 100.' },
  { step: STEP.identity, label: 'State', value: '', message: 'The state is missing.' },
  { step: STEP.identity, label: 'State', value: long(101), message: 'The state has 101 characters and may have at most 100.' },
  { step: STEP.identity, label: 'Postal code', value: '', message: 'The postal code is missing.' },
  { step: STEP.identity, label: 'Postal code', value: '12345678901', message: 'The postal code has 11 characters and may have at most 10.' },
  { step: STEP.identity, label: 'Country', value: '', message: 'The country is missing.' },
  { step: STEP.brand, label: 'Brand name', value: '', message: 'The business name is missing.' },
  { step: STEP.brand, label: 'Brand name', value: 'ab', message: 'The business name has 2 characters and needs at least 3.' },
  { step: STEP.brand, label: 'Brand name', value: long(101), message: 'The business name has 101 characters and may have at most 100.' },
  { step: STEP.brand, label: 'Brand name', value: 'Juniper Home Services LLC', message: 'The brand name is the legal name with its company suffix.', kind: 'warning', fix: /Use the name customers know you by/ },
  { step: STEP.brand, label: 'Website', value: '', message: 'The website is missing.' },
  { step: STEP.brand, label: 'Website', value: 'juniper-home.example.com', message: 'The website is not in the format Sent accepts.', fix: 'Use a full address that starts with http:// or https://, for example https://example.com.' },
  { step: STEP.brand, label: 'Website', value: 'ftp://example.com', message: 'The website is not in the format Sent accepts.' },
  { step: STEP.brand, label: 'Website', value: `https://example.com/${long(91)}`, message: 'The website has 111 characters and may have at most 100.' },
  { step: STEP.brand, label: 'Contact name', value: '', message: 'The contact name is missing.' },
  { step: STEP.brand, label: 'Contact name', value: long(101), message: 'The contact name has 101 characters and may have at most 100.' },
  { step: STEP.brand, label: 'Contact email', value: '', message: 'The contact email is missing.' },
  { step: STEP.brand, label: 'Contact email', value: 'dana-at-example', message: 'The contact email is not in the format Sent accepts.', fix: 'Use an address like name@example.com.' },
  { step: STEP.brand, label: 'Contact email', value: 'a@b', message: 'The contact email is not in the format Sent accepts.' },
  { step: STEP.brand, label: 'Contact email', value: 'a b@c.com', message: 'The contact email is not in the format Sent accepts.' },
  { step: STEP.brand, label: 'Contact phone', value: '', message: 'The contact phone is missing.' },
  { step: STEP.brand, label: 'Contact phone', value: '212 555 0142', message: 'The contact phone is not in the format Sent accepts.', fix: /Use E\.164: a plus sign, the country code and the number, with no spaces, for example \+12125550142\./ },
  { step: STEP.brand, label: 'Contact phone', value: '+0123456', message: 'The contact phone is not in the format Sent accepts.' },
  { step: STEP.brand, label: 'Contact phone', value: '+1234567890123456', message: 'The contact phone is not in the format Sent accepts.' },
];

const campaign: Case[] = [
  { step: STEP.useCase, label: 'Campaign description', value: '', message: 'The description is missing.' },
  { step: STEP.useCase, label: 'Campaign description', value: 'Too short for the registry.', message: 'The description has 27 characters and needs at least 40.', fix: 'Write at least 40 characters in the description.' },
  { step: STEP.useCase, label: 'Messages per day', value: '', message: 'The expected volume is missing.', fix: 'Enter the number of messages this campaign will send per day, as a whole number such as 1000.' },
  { step: STEP.useCase, label: 'Messages per day', value: 'lots', message: 'The volume is not a positive whole number.', fix: 'Enter the messages you expect to send per day as digits only, for example 1000.' },
  { step: STEP.useCase, label: 'Messages per day', value: '0', message: 'The volume is not a positive whole number.' },
  { step: STEP.useCase, label: 'Messages per day', value: '-5', message: 'The volume is not a positive whole number.' },
  { step: STEP.useCase, label: 'Messages per day', value: '1.5', message: 'The volume is not a positive whole number.' },
  { step: STEP.useCase, label: 'Messages per day', value: '1,000', message: 'The volume is not a positive whole number.' },
  { step: STEP.useCase, label: 'Messages per day', value: '1e3', message: 'The volume is not a positive whole number.' },
  { step: STEP.useCase, label: 'Messages per day', value: '9'.repeat(16), message: 'The volume is not a positive whole number.' },
  { step: STEP.consent, label: 'How people opt in', value: '', message: 'The message flow is missing.' },
  { step: STEP.consent, label: 'How people opt in', value: 'Short.', message: 'The message flow has 6 characters and needs at least 40.' },
  { step: STEP.consent, label: 'How people opt in', value: long(4097), message: 'The message flow has 4097 characters and may have at most 4096.' },
  { step: STEP.consent, label: 'How people opt in', value: 'People tell us they want texts when they call us on the phone.', message: 'The consent narrative is short, and carriers reject vague descriptions.', kind: 'warning' },
  { step: STEP.consent, label: 'How people opt in', value: 'Customers tick a checkbox on our checkout page to receive texts about their orders, and may stop any time by replying.', message: 'The consent narrative does not say that the checkbox starts unchecked.', kind: 'warning' },
  { step: STEP.consent, label: 'How people opt in', value: 'Customers tell our staff in person, from a script, that they want texts about their visit and we text them back.', message: 'The consent narrative does not say that consent is not a condition of purchase.', kind: 'warning' },
  { step: STEP.consent, label: 'Opt in keywords', value: '', message: 'The opt in keywords is missing.' },
  { step: STEP.consent, label: 'Opt in keywords', value: 'START,,YES', message: 'The opt in keywords are a comma separated list with an empty entry.', fix: 'Write the keywords separated by commas, for example START,YES.' },
  { step: STEP.consent, label: 'Opt in keywords', value: 'YES', message: 'The opt in keywords do not include START.', kind: 'warning' },
  { step: STEP.consent, label: 'Opt out keywords', value: '', message: 'The opt out keywords is missing.' },
  { step: STEP.consent, label: 'Opt out keywords', value: 'CANCEL', message: 'The opt out keywords do not include STOP.', kind: 'warning' },
  { step: STEP.consent, label: 'Opt out keywords', value: 'START,STOP', message: /START is in the opt in keywords and in the opt out keywords\./, kind: 'warning' },
  { step: STEP.consent, label: 'Help keywords', value: '', message: 'The help keywords is missing.' },
  { step: STEP.consent, label: 'Help keywords', value: 'INFO', message: 'The help keywords do not include HELP.', kind: 'warning' },
  { step: STEP.consent, label: 'Reply to START', value: '', message: 'The opt in message is missing.' },
  { step: STEP.consent, label: 'Reply to START', value: 'Too short', message: 'The opt in message has 9 characters and needs at least 20.' },
  { step: STEP.consent, label: 'Reply to START', value: long(1025), message: 'The opt in message has 1025 characters and may have at most 1024.' },
  { step: STEP.consent, label: 'Reply to START', value: 'Welcome aboard, thanks for joining the list today.', message: /The opt in confirmation does not mention the brand name \(Juniper Home Services\), "Reply HELP for help", "Reply STOP to opt out", "Msg & data rates may apply" or "Msg frequency may vary"\./, kind: 'warning' },
  { step: STEP.consent, label: 'Reply to STOP', value: '', message: 'The opt out message is missing.' },
  { step: STEP.consent, label: 'Reply to STOP', value: 'Done, thanks.', message: 'The opt out message has 13 characters and needs at least 20.' },
  { step: STEP.consent, label: 'Reply to STOP', value: 'Alright then, we will keep in touch soon.', message: /The opt out confirmation does not mention the brand name \(Juniper Home Services\), that the person is unsubscribed or that no more messages will be sent\./, kind: 'warning' },
  { step: STEP.consent, label: 'Reply to HELP', value: '', message: 'The help message is missing.' },
  { step: STEP.consent, label: 'Reply to HELP', value: 'Ask us anything at all, anytime.', message: /The help reply does not mention the brand name \(Juniper Home Services\) or an email, a toll free number or a URL where support can be reached\./, kind: 'warning' },
  { step: STEP.consent, label: 'Privacy policy link', value: '', message: 'The privacy policy link is missing.' },
  { step: STEP.consent, label: 'Privacy policy link', value: 'example.com/privacy', message: 'The privacy policy link is not in the format Sent accepts.' },
  { step: STEP.consent, label: 'Terms and conditions link', value: '', message: 'The terms and conditions link is missing.' },
  { step: STEP.consent, label: 'Terms and conditions link', value: 'javascript:alert(1)', message: 'The terms and conditions link is not in the format Sent accepts.' },
];

async function open(page: import('@playwright/test').Page) {
  // every open reads the account a few times, and one address may read 240 times a minute, so each open comes from its own address
  await page.context().setExtraHTTPHeaders({ 'x-forwarded-for': `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}` });
  await page.goto('/healthz');
  await page.evaluate(() => sessionStorage.clear());
  const settled = page.waitForResponse((r) => r.url().includes('/api/market?profile=e0000006'));
  await page.goto('/onboard?sample=1');
  await settled;
  await expect(f(page, 'Legal business name')).toHaveValue('Juniper Home Services LLC');
  await expect(page.getByTestId('owner')).toHaveValue(/^e0000006/);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(150);
}

// One test for each case, each from a fresh page, so no case depends on the one before it.
for (const [group, cases] of [['brand', brand], ['campaign', campaign]] as const) {
  cases.forEach((c, index) => {
    test(`${group} rule ${index + 1}: ${c.label} = "${c.value.slice(0, 20)}" shows its text`, async ({ page }) => {
      await reset(page);
      await open(page);
      await goStep(page, c.step);
      const input = f(page, c.label);
      const where = page.locator('section.step').locator(c.kind === 'warning' ? '.findings.warning' : '.findings.error');
      await input.fill(c.value);
      await input.blur();
      await expect(where.filter({ hasText: c.message }).first()).toBeVisible();
      if (c.kind !== 'warning') await expect(input).toHaveAttribute('aria-invalid', 'true');
      if (c.fix) await expect(where.filter({ hasText: c.fix }).first()).toBeVisible();
    });
  });
}
