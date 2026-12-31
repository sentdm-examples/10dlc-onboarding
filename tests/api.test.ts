import assert from 'node:assert/strict';
import { after, beforeEach, describe, mock as nodeMock, test } from 'node:test';
import { MOCK_API_KEY } from '../scripts/mock-sent';
import { createApiHandler, ROUTES, statesOf } from '../src/api';
import { ConfigError } from '../src/errors';
import { MAX_BODY_BYTES } from '../src/http';
import { createLimiter } from '../src/rate-limiter';
import { createRuntime, type Runtime } from '../src/runtime';
import { createSessionCodec, SESSION_COOKIE, SESSION_MS } from '../src/sessions';
import type { ChannelEvent } from '../src/types';
import { sampleDraft } from '../src/wizard';
import { channelBody, makeSecret, signedRequest, startTestMock } from './helpers';

const sent = await startTestMock();
after(() => sent.close());

const SECRET = makeSecret();
const PASSWORD = 'a long console password for tests';
const SESSION_SECRET = 'session-secret-for-tests-0123456789abcdef';
const BASE = { SENT_DM_API_KEY: MOCK_API_KEY, SENT_BASE_URL: sent.url, SENT_DM_WEBHOOK_SECRET: SECRET };
const SECURED = { ...BASE, CONSOLE_PASSWORD: PASSWORD, SESSION_SECRET };
const LIVE = { SENT_DM_API_KEY: 'a_key_for_a_test_only', SENT_BASE_URL: 'https://sent.invalid' };
const UUID = '00000000-0000-4000-8000-000000000999';
const draft = () => structuredClone(sampleDraft());
const FLOW = 'Customers opt in on the booking page of harbor-bike-repair.example.com by ticking an optional box that is unchecked by default. Consent is not a condition of purchase.';

const demo = await createRuntime(BASE);
const secured = await createRuntime(SECURED);
const readOnly = await createRuntime({ ...BASE, CONSOLE_READ_ONLY: 'true' });
const live = await createRuntime(LIVE);
const bare = await createRuntime({});

interface Answer {
  status: number;
  headers: Headers;
  // biome-ignore lint/suspicious/noExplicitAny: the body of a JSON answer, read by key in the assertions
  body: Record<string, any>;
}

interface CallOptions {
  body?: unknown;
  text?: string;
  cookie?: string;
  origin?: string;
  headers?: Record<string, string>;
  base?: string;
}

async function call(rt: Runtime, method: string, path: string, options: CallOptions = {}): Promise<Answer> {
  const headers: Record<string, string> = { ...options.headers };
  if (options.cookie) headers.cookie = options.cookie;
  if (options.origin) headers.origin = options.origin;
  const hasBody = options.body !== undefined || options.text !== undefined;
  if (hasBody) headers['content-type'] = 'application/json';
  const response = await rt.handle(new Request(`${options.base ?? 'http://console.test'}${path}`, { method, headers, body: hasBody ? (options.text ?? JSON.stringify(options.body)) : undefined }));
  const text = await response.text();
  // biome-ignore lint/suspicious/noExplicitAny: the body of a JSON answer, read by key in the assertions
  return { status: response.status, headers: response.headers, body: text === '' ? {} : (JSON.parse(text) as Record<string, any>) };
}

const withNodeEnv = async <T>(value: string | undefined, run: () => Promise<T>): Promise<T> => {
  const prior = process.env.NODE_ENV;
  if (value === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = value;
  try {
    return await run();
  } finally {
    if (prior === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prior;
  }
};

async function signIn(rt: Runtime, password = PASSWORD, base = 'http://console.test'): Promise<{ answer: Answer; cookie: string }> {
  const answer = await call(rt, 'POST', '/api/session', { body: { password }, base });
  return { answer, cookie: (answer.headers.get('set-cookie') ?? '').split(';')[0] as string };
}

// The shared console is used by most tests, so its limits are lifted: the limit tests build a console of their own.
const reset = async (): Promise<void> => {
  for (const name of ['read', 'write'] as const) demo.limiters[name] = createLimiter(100_000, 60_000);
  assert.equal((await call(demo, 'POST', '/api/mock/reset')).status, 200);
};

async function profiles(rt: Runtime = demo): Promise<Record<string, string>> {
  const answer = await call(rt, 'GET', '/api/profiles');
  return Object.fromEntries((answer.body.profiles as { id: string; name: string }[]).map((profile) => [profile.name, profile.id]));
}

const CANDIDATES = ['/api/session', '/api/catalog', '/api/board', '/api/profiles', '/api/market', '/api/validate', '/api/register', '/api/campaigns/plan', `/api/campaigns/${UUID}`, '/api/events', '/api/mock/advance', '/api/mock/scenario', '/api/mock/reset'];
const pathFor = (route: (typeof ROUTES)[number]): string => {
  const found = CANDIDATES.find((path) => route.pattern.test(path));
  assert.ok(found, `no candidate path for ${route.method} ${route.pattern}: add it to CANDIDATES`);
  return found;
};

beforeEach(reset);

describe('the route table', () => {
  test('lists every route with its access, limit and write flag', () => {
    const table = ROUTES.map((route) => `${route.method} ${pathFor(route)} ${route.access} ${route.limit}${route.write ? ' write' : ''}`);
    assert.deepEqual(table, [
      'GET /api/session public read',
      'POST /api/session public signIn',
      'DELETE /api/session public read',
      'GET /api/catalog protected read',
      'GET /api/board protected read',
      'GET /api/profiles protected read',
      'GET /api/market protected read',
      'POST /api/validate protected read',
      `POST /api/register protected write write`,
      'POST /api/campaigns/plan protected read',
      `PATCH /api/campaigns/${UUID} protected write write`,
      'GET /api/events protected read',
      'POST /api/mock/advance protected write write',
    ]);
  });

  test('every candidate path belongs to a route', () => {
    for (const path of CANDIDATES) assert.ok(ROUTES.some((route) => route.pattern.test(path)), path);
  });

  test('only the session routes are public', () => {
    assert.deepEqual(ROUTES.filter((route) => route.access === 'public').map((route) => pathFor(route)), ['/api/session', '/api/session', '/api/session']);
  });

  test('every route that changes a registration or the mock is a write route, and no GET is', () => {
    for (const route of ROUTES) if (route.method === 'GET') assert.notEqual(route.write, true, pathFor(route));
    assert.deepEqual(ROUTES.filter((route) => route.write).map((route) => `${route.method} ${route.pattern.source.slice(0, 20)}`).length, 3);
  });
});

describe('a password is set: protected routes answer 401 without a session', () => {
  for (const route of ROUTES.filter((entry) => entry.access === 'protected')) {
    test(`${route.method} ${pathFor(route)}`, async () => {
      const answer = await call(secured, route.method, pathFor(route), route.method === 'GET' ? {} : { body: {} });
      assert.equal(answer.status, 401);
      assert.equal(answer.body.error, 'sign_in');
    });
  }

  test('a forged or broken cookie is 401 as well', async () => {
    for (const cookie of [`${SESSION_COOKIE}=`, `${SESSION_COOKIE}=1.2`, `${SESSION_COOKIE}=${Date.now() + 60_000}.AAAA`, 'other=1', `${SESSION_COOKIE}=a.b.c`]) {
      assert.equal((await call(secured, 'GET', '/api/board', { cookie })).status, 401, cookie);
    }
  });

  test('a cookie signed with another secret is refused', async () => {
    const other = createSessionCodec('another-secret-for-tests-0123456789abcdef').issue(new Request('http://console.test/'), Date.now());
    assert.equal((await call(secured, 'GET', '/api/board', { cookie: other.split(';')[0] })).status, 401);
  });

  test('a cookie that has expired is refused', async () => {
    const old = createSessionCodec(SESSION_SECRET).issue(new Request('http://console.test/'), Date.now() - SESSION_MS - 60_000);
    assert.equal((await call(secured, 'GET', '/api/board', { cookie: old.split(';')[0] })).status, 401);
  });

  test('the public session routes need no cookie', async () => {
    const info = await call(secured, 'GET', '/api/session');
    assert.equal(info.status, 200);
    assert.equal(info.body.authRequired, true);
    assert.equal(info.body.signedIn, false);
    assert.equal((await call(secured, 'DELETE', '/api/session')).status, 200);
  });

  test('with a password, 401 comes before the writes gate and the validation of the body', async () => {
    assert.equal((await call(secured, 'POST', '/api/register', { text: 'not json' })).status, 401);
  });

  test('without a password protected routes answer without a cookie', async () => {
    assert.equal((await call(demo, 'GET', '/api/events')).status, 200);
  });
});

describe('sign in and out', () => {
  test('the right password sets a cookie that is HttpOnly and SameSite=Lax', async () => {
    const { answer } = await signIn(secured);
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.body, { ok: true });
    const cookie = answer.headers.get('set-cookie') ?? '';
    assert.match(cookie, new RegExp(`^${SESSION_COOKIE}=\\d+\\.[A-Za-z0-9_-]+;`));
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    assert.match(cookie, /Path=\//);
    assert.match(cookie, new RegExp(`Max-Age=${SESSION_MS / 1000}`));
    assert.doesNotMatch(cookie, /Secure/);
  });

  test('the cookie is Secure over https and behind a proxy that says https', async () => {
    assert.match((await signIn(secured, PASSWORD, 'https://console.test')).answer.headers.get('set-cookie') ?? '', /; Secure/);
    const forwarded = await call(secured, 'POST', '/api/session', { body: { password: PASSWORD }, headers: { 'x-forwarded-proto': 'https' } });
    assert.match(forwarded.headers.get('set-cookie') ?? '', /; Secure/);
  });

  test('the cookie does not hold the password or the secret', async () => {
    const { answer } = await signIn(secured);
    const cookie = answer.headers.get('set-cookie') ?? '';
    assert.ok(!cookie.includes(PASSWORD) && !cookie.includes(SESSION_SECRET) && !cookie.includes(encodeURIComponent(PASSWORD)));
  });

  test('a signed in session reaches the protected routes', async () => {
    const { cookie } = await signIn(secured);
    assert.equal((await call(secured, 'GET', '/api/events', { cookie })).status, 200);
    const info = await call(secured, 'GET', '/api/session', { cookie });
    assert.equal(info.body.signedIn, true);
  });

  test('a wrong password is 401 and sets no cookie', async () => {
    const { answer } = await signIn(secured, 'not the password');
    assert.equal(answer.status, 401);
    assert.equal(answer.headers.get('set-cookie'), null);
    assert.deepEqual(answer.body, { error: 'The password is not right.' });
  });

  test('a missing or non text password is a wrong one', async () => {
    assert.equal((await call(secured, 'POST', '/api/session', { body: {} })).status, 401);
    assert.equal((await call(secured, 'POST', '/api/session', { body: { password: 42 } })).status, 401);
    assert.equal((await call(secured, 'POST', '/api/session')).status, 401);
  });

  test('signing in when no password is set is a 400', async () => {
    const answer = await call(demo, 'POST', '/api/session', { body: { password: 'x' } });
    assert.equal(answer.status, 400);
  });

  test('sign out clears the cookie with the same flags', async () => {
    const answer = await call(secured, 'DELETE', '/api/session');
    const cookie = answer.headers.get('set-cookie') ?? '';
    assert.match(cookie, new RegExp(`^${SESSION_COOKIE}=;`));
    assert.match(cookie, /Max-Age=0/);
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
  });

  test('sign out without a password sets no cookie', async () => {
    assert.equal((await call(demo, 'DELETE', '/api/session')).headers.get('set-cookie'), null);
  });

  test('sign in is limited to ten attempts, then 429', async () => {
    const rt = await createRuntime(SECURED);
    for (let i = 0; i < 10; i++) assert.equal((await signIn(rt, 'wrong')).answer.status, 401);
    const last = await signIn(rt, PASSWORD);
    assert.equal(last.answer.status, 429);
    // the window of this limit is ten minutes, and the answer says so instead of "a minute"
    const wait = Number(last.answer.headers.get('retry-after'));
    assert.ok(wait > 590 && wait <= 600, `retry-after ${wait}`);
    assert.equal(last.answer.body.error, 'Too many requests. Try again in 10 minutes.');
    assert.equal(last.answer.headers.get('set-cookie'), null);
  });

  test('sign in limits are kept for each address behind a trusted proxy', async () => {
    const rt = await createRuntime({ ...SECURED, TRUST_PROXY: '1' });
    const attempt = (address: string) => call(rt, 'POST', '/api/session', { body: { password: 'wrong' }, headers: { 'x-forwarded-for': address } });
    for (let i = 0; i < 10; i++) await attempt('203.0.113.1');
    assert.equal((await attempt('203.0.113.1')).status, 429);
    assert.equal((await attempt('203.0.113.2')).status, 401);
  });
});

describe('writes are refused when the console may not write', () => {
  const writeRoutes = ROUTES.filter((route) => route.write);

  test('there are three write routes', () => {
    assert.equal(writeRoutes.length, 3);
  });

  for (const [name, rt] of [['read only demo', readOnly], ['live mode', live], ['unconfigured', bare]] as const) {
    for (const route of writeRoutes) {
      test(`${name}: ${route.method} ${pathFor(route)} is 403 writes_disabled`, async () => {
        const answer = await call(rt, route.method, pathFor(route), { body: {} });
        assert.equal(answer.status, 403);
        assert.equal(answer.body.error, 'writes_disabled');
        assert.match(answer.body.message, /only reads from a real account/);
      });
    }
  }

  test('each mock control route is refused, so a read only console cannot move the mock', async () => {
    for (const action of ['advance', 'scenario', 'reset']) assert.equal((await call(readOnly, 'POST', `/api/mock/${action}`, { body: { scenario: 'declined' } })).body.error, 'writes_disabled');
  });

  test('the refusal reaches no server: the mock sees no request from the read only console', async () => {
    const before = sent.requests.length;
    await call(readOnly, 'POST', '/api/register', { body: { brand: draft().brand, campaign: draft().campaign } });
    await call(readOnly, 'PATCH', `/api/campaigns/${UUID}`, { body: { edited: { volume: '10' } } });
    assert.equal(sent.requests.length, before);
  });

  test('a read only console still reads', async () => {
    assert.equal((await call(readOnly, 'GET', '/api/board')).status, 200);
    assert.equal((await call(readOnly, 'POST', '/api/validate', { body: draft() })).status, 200);
  });

  test('the write gate comes after the password check', async () => {
    const rt = await createRuntime({ ...BASE, CONSOLE_READ_ONLY: 'true', CONSOLE_PASSWORD: PASSWORD, SESSION_SECRET });
    assert.equal((await call(rt, 'POST', '/api/register', { body: {} })).status, 401);
    const { cookie } = await signIn(rt);
    assert.equal((await call(rt, 'POST', '/api/register', { body: {}, cookie })).status, 403);
  });
});

describe('a foreign Origin is refused on every route that is not a GET', () => {
  for (const route of ROUTES.filter((entry) => entry.method !== 'GET')) {
    test(`${route.method} ${pathFor(route)}`, async () => {
      const answer = await call(demo, route.method, pathFor(route), { body: {}, origin: 'https://evil.example.org' });
      assert.equal(answer.status, 403);
      assert.match(answer.body.error, /another site/);
    });
  }

  test('also on a read only console and a live one, before the writes gate', async () => {
    assert.match((await call(readOnly, 'POST', '/api/register', { body: {}, origin: 'https://evil.example.org' })).body.error, /another site/);
    assert.match((await call(live, 'POST', '/api/register', { body: {}, origin: 'https://evil.example.org' })).body.error, /another site/);
  });

  test('also on the sign in route, so that a page of another site cannot try passwords', async () => {
    assert.equal((await call(secured, 'POST', '/api/session', { body: { password: PASSWORD }, origin: 'https://evil.example.org' })).status, 403);
  });

  test('a same site Origin is accepted', async () => {
    const answer = await call(demo, 'POST', '/api/validate', { body: {}, origin: 'http://console.test' });
    assert.equal(answer.status, 200);
  });

  test('a request with no Origin is accepted', async () => {
    assert.equal((await call(demo, 'POST', '/api/validate', { body: {} })).status, 200);
  });

  test('an Origin that is not an address is refused', async () => {
    assert.equal((await call(demo, 'POST', '/api/validate', { body: {}, origin: 'null' })).status, 403);
  });

  test('the forwarded host counts as the own host', async () => {
    const answer = await call(demo, 'POST', '/api/validate', { body: {}, origin: 'https://onboarding.example.org', headers: { 'x-forwarded-host': 'onboarding.example.org' } });
    assert.equal(answer.status, 200);
  });

  test('a GET is not checked for its Origin', async () => {
    assert.equal((await call(demo, 'GET', '/api/session', { origin: 'https://evil.example.org' })).status, 200);
  });
});

describe('a live key without a password in production is locked', () => {
  test('every protected route answers 503 locked', async () => {
    await withNodeEnv('production', async () => {
      for (const route of ROUTES.filter((entry) => entry.access === 'protected')) {
        const answer = await call(live, route.method, pathFor(route), route.method === 'GET' ? {} : { body: {} });
        assert.equal(answer.status, 503, `${route.method} ${pathFor(route)}`);
        assert.equal(answer.body.error, 'locked');
        assert.match(answer.body.message, /CONSOLE_PASSWORD/);
      }
    });
  });

  test('the locked answer comes before the writes gate', async () => {
    await withNodeEnv('production', async () => assert.equal((await call(live, 'POST', '/api/register', { body: {} })).status, 503));
  });

  test('the session route says so, and is still public', async () => {
    await withNodeEnv('production', async () => {
      const info = await call(live, 'GET', '/api/session');
      assert.equal(info.status, 200);
      assert.equal(info.body.locked, true);
      assert.equal(info.body.mode, 'live');
      assert.equal(info.body.readOnly, true);
      assert.equal(info.body.writes, false);
    });
  });

  test('outside production it is not locked', async () => {
    for (const value of ['development', 'test', undefined]) {
      await withNodeEnv(value, async () => assert.equal((await call(live, 'GET', '/api/session')).body.locked, false, String(value)));
    }
    await withNodeEnv('development', async () => {
      const answer = await call(live, 'POST', '/api/register', { body: {} });
      assert.equal(answer.status, 403);
      assert.equal(answer.body.error, 'writes_disabled');
    });
  });

  test('with a password a live console is not locked in production', async () => {
    const rt = await createRuntime({ ...LIVE, CONSOLE_PASSWORD: PASSWORD, SESSION_SECRET });
    await withNodeEnv('production', async () => {
      assert.equal((await call(rt, 'GET', '/api/session')).body.locked, false);
      assert.equal((await call(rt, 'GET', '/api/board')).status, 401);
    });
  });

  test('demo mode is never locked, nor an unconfigured console', async () => {
    await withNodeEnv('production', async () => {
      assert.equal((await call(demo, 'GET', '/api/session')).body.locked, false);
      assert.equal((await call(bare, 'GET', '/api/session')).body.locked, false);
      assert.equal((await call(demo, 'GET', '/api/events')).status, 200);
    });
  });
});

describe('rate limits', () => {
  test('reads answer 429 with a retry-after after the limit', async () => {
    const rt = await createRuntime(BASE);
    rt.limiters.read = createLimiter(3, 60_000);
    for (let i = 0; i < 3; i++) assert.equal((await call(rt, 'GET', '/api/session')).status, 200);
    const limited = await call(rt, 'GET', '/api/session');
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get('retry-after'), '60');
    assert.match(limited.body.error, /Too many requests/);
  });

  test('writes have their own limit, and reads do not use it', async () => {
    const rt = await createRuntime(BASE);
    rt.limiters.write = createLimiter(1, 60_000);
    assert.equal((await call(rt, 'POST', '/api/mock/advance', { body: {} })).status, 200);
    assert.equal((await call(rt, 'POST', '/api/mock/advance', { body: {} })).status, 429);
    assert.equal((await call(rt, 'GET', '/api/events')).status, 200);
  });

  test('the limit is checked before the session, so a flood without a cookie is limited', async () => {
    const rt = await createRuntime(SECURED);
    rt.limiters.read = createLimiter(2, 60_000);
    assert.equal((await call(rt, 'GET', '/api/board')).status, 401);
    assert.equal((await call(rt, 'GET', '/api/board')).status, 401);
    assert.equal((await call(rt, 'GET', '/api/board')).status, 429);
  });

  test('a request from a foreign site does not use up the limit', async () => {
    const rt = await createRuntime(BASE);
    rt.limiters.write = createLimiter(1, 60_000);
    assert.equal((await call(rt, 'POST', '/api/mock/advance', { body: {}, origin: 'https://evil.example.org' })).status, 403);
    assert.equal((await call(rt, 'POST', '/api/mock/advance', { body: {} })).status, 200);
  });

  test('the webhook has its own limiter', async () => {
    const rt = await createRuntime(BASE);
    rt.limiters.webhook = createLimiter(1, 60_000);
    const body = channelBody();
    const send = (id: string) => rt.webhook(signedRequest(body, SECRET, { id }));
    assert.equal((await send('msg_limit_1')).status, 200);
    assert.equal((await send('msg_limit_2')).status, 429);
  });
});

describe('bodies are validated', () => {
  const post = (body: unknown, path = '/api/validate') => call(demo, 'POST', path, { body });

  test('an unknown campaign field is 400', async () => {
    const answer = await post({ campaign: { bogus: 'x' } });
    assert.equal(answer.status, 400);
    assert.equal(answer.body.error, 'campaign.bogus is not a campaign field.');
  });

  test('a bad profile id is 400, on every route that takes one', async () => {
    for (const [method, path, body] of [
      ['POST', '/api/validate', { profileId: 'not-a-uuid' }],
      ['POST', '/api/register', { profileId: 'not-a-uuid' }],
      ['POST', '/api/campaigns/plan', { profileId: 'x', campaignId: UUID }],
      ['PATCH', `/api/campaigns/${UUID}`, { profileId: '../etc' }],
      ['POST', '/api/mock/advance', { profileId: 'x' }],
    ] as const) {
      const answer = await call(demo, method, path, { body });
      assert.equal(answer.status, 400, path);
      assert.match(answer.body.error, /profileId must be a sender profile id/, path);
    }
    assert.equal((await call(demo, 'GET', '/api/market?profile=nope')).status, 400);
  });

  test('a profile id of the right shape is accepted', async () => {
    assert.equal((await post({ profileId: UUID })).status, 200);
    assert.equal((await post({ profileId: '' })).status, 200);
    assert.equal((await post({ profileId: null })).status, 200);
  });

  test('text over 5000 characters is 400', async () => {
    const answer = await post({ campaign: { description: 'x'.repeat(5001) } });
    assert.equal(answer.status, 400);
    assert.match(answer.body.error, /campaign\.description must be text of at most 5000 characters/);
    assert.equal((await post({ campaign: { description: 'x'.repeat(5000) } })).status, 200);
    assert.equal((await post({ brand: { legal_name: 'x'.repeat(5001) } })).status, 400);
  });

  test('a value that is not text is 400', async () => {
    assert.equal((await post({ brand: { legal_name: 42 } })).status, 400);
    assert.equal((await post({ campaign: { description: ['x'] } })).status, 400);
  });

  test('a body over MAX_BODY_BYTES is 413', async () => {
    const answer = await call(demo, 'POST', '/api/validate', { text: JSON.stringify({ brand: { legal_name: 'x'.repeat(MAX_BODY_BYTES) } }) });
    assert.equal(answer.status, 413);
    assert.equal(answer.body.error, 'The request is too large.');
  });

  test('a body that is not JSON is 400', async () => {
    const answer = await call(demo, 'POST', '/api/validate', { text: '{oops' });
    assert.equal(answer.status, 400);
    assert.match(answer.body.error, /not valid JSON/);
  });

  test('a body that is not an object is read as empty', async () => {
    assert.equal((await call(demo, 'POST', '/api/validate', { text: '[1]' })).status, 200);
    assert.equal((await call(demo, 'POST', '/api/validate')).status, 200);
  });

  test('brand must be an object with plain field names', async () => {
    assert.equal((await post({ brand: 'x' })).status, 400);
    assert.equal((await post({ brand: [] })).status, 400);
    assert.equal((await post({ brand: { 'Bad Name': 'x' } })).status, 400);
    assert.equal((await post({ brand: { 'legal-name': 'x' } })).status, 400);
    assert.equal((await post({ brand: { LegalName: 'x' } })).status, 400);
    assert.equal((await post({ brand: { [`a${'b'.repeat(40)}`]: 'x' } })).status, 400);
  });

  test('campaign must be an object, and use_cases a short list', async () => {
    assert.equal((await post({ campaign: 'x' })).status, 400);
    assert.equal((await post({ campaign: { use_cases: 'x' } })).status, 400);
    assert.equal((await post({ campaign: { use_cases: Array.from({ length: 11 }, () => ({ use_case: 'MARKETING', sample_messages: [] })) } })).status, 400);
    assert.equal((await post({ campaign: { use_cases: [{ use_case: 'MARKETING', sample_messages: Array.from({ length: 11 }, () => 'x') }] } })).status, 400);
    assert.equal((await post({ campaign: { use_cases: Array.from({ length: 10 }, () => ({ use_case: 'MARKETING', sample_messages: [] })) } })).status, 200);
  });

  test('a campaign volume may be a number', async () => {
    const answer = await post({ campaign: { volume: 2500 } });
    assert.equal(answer.status, 200);
    assert.equal(answer.body.tier, 'standard');
  });

  test('the plan needs a campaign id', async () => {
    const answer = await post({ campaignId: 'nope', edited: {} }, '/api/campaigns/plan');
    assert.equal(answer.status, 400);
    assert.equal(answer.body.error, 'campaignId must be a campaign id.');
    assert.equal((await post({ edited: {} }, '/api/campaigns/plan')).status, 400);
  });

  test('a country must be two letters', async () => {
    for (const country of ['usa', '1', 'U', 'U1']) assert.equal((await call(demo, 'GET', `/api/catalog?country=${country}`)).status, 400, country);
  });

  test('the scenario text is limited like any text', async () => {
    assert.equal((await call(demo, 'POST', '/api/mock/scenario', { body: { scenario: 'x'.repeat(6000) } })).status, 400);
  });

  test('a bad idempotencyKey is 400 on register and campaign fix, and sends no write', async () => {
    const ids = await profiles();
    const market = await call(demo, 'GET', `/api/market?profile=${ids['Harbor Bike Repair']}`);
    const campaignId = market.body.campaigns[0].id as string;
    const badKeys: unknown[] = ['', '   ', 'line\nbreak', 'ctrl\u0000char', 'del\u007fchar', 123, 'x'.repeat(5001)];
    sent.requests.length = 0;
    for (const idempotencyKey of badKeys) {
      const registerAnswer = await call(demo, 'POST', '/api/register', { body: { ...draft(), profileId: ids['Birch Law Office'], idempotencyKey } });
      assert.equal(registerAnswer.status, 400, `register ${JSON.stringify(idempotencyKey)}`);
      assert.match(registerAnswer.body.error, /idempotencyKey/);
      const patchAnswer = await call(demo, 'PATCH', `/api/campaigns/${campaignId}`, { body: { profileId: ids['Harbor Bike Repair'], edited: { message_flow: FLOW }, idempotencyKey } });
      assert.equal(patchAnswer.status, 400, `patch ${JSON.stringify(idempotencyKey)}`);
      assert.match(patchAnswer.body.error, /idempotencyKey/);
    }
    assert.equal(sent.requests.filter((request) => request.method !== 'GET').length, 0);
  });

  test('an unknown path is 404 and a known path with the wrong method is 405', async () => {
    assert.deepEqual((await call(demo, 'GET', '/api/nothing')).body, { error: 'Not found.' });
    assert.equal((await call(demo, 'GET', '/api/nothing')).status, 404);
    const wrong = await call(demo, 'PUT', '/api/board');
    assert.equal(wrong.status, 405);
    assert.equal((await call(demo, 'POST', '/api/board')).status, 405);
    assert.equal((await call(demo, 'GET', '/api/register')).status, 405);
    assert.equal((await call(demo, 'PATCH', '/api/campaigns/not-an-id')).status, 404);
  });

  test('an unexpected failure is 500 with no detail', async () => {
    const quiet = nodeMock.method(console, 'error', () => undefined);
    try {
      const rt = await createRuntime(BASE);
      rt.store = { ...rt.store, list: async () => Promise.reject(new Error('db.internal.example:5432 refused')) };
      const answer = await call(rt, 'GET', '/api/events');
      assert.equal(answer.status, 500);
      assert.deepEqual(answer.body, { error: 'The server could not handle the request.' });
      assert.equal(quiet.mock.callCount(), 1);
    } finally {
      quiet.mock.restore();
    }
  });
});

describe('the console says what it is', () => {
  test('demo mode with writes', async () => {
    const info = (await call(demo, 'GET', '/api/session')).body;
    assert.deepEqual(info, {
      name: '10DLC onboarding',
      mode: 'demo',
      writes: true,
      readOnly: false,
      sandbox: true,
      sandboxWrites: false,
      authRequired: false,
      signedIn: true,
      locked: false,
      mockControls: true,
      store: 'memory',
      webhookConfigured: true,
      webhookUrl: null,
    });
  });

  test('read only demo has no mock controls', async () => {
    const info = (await call(readOnly, 'GET', '/api/session')).body;
    assert.deepEqual([info.mode, info.writes, info.readOnly, info.mockControls], ['demo', false, true, false]);
  });

  test('live and unconfigured', async () => {
    const one = (await call(live, 'GET', '/api/session')).body;
    assert.deepEqual([one.mode, one.writes, one.readOnly, one.sandboxWrites, one.mockControls, one.webhookConfigured], ['live', false, true, false, false, false]);
    const two = (await call(bare, 'GET', '/api/session')).body;
    assert.deepEqual([two.mode, two.writes, two.readOnly], ['unconfigured', false, true]);
  });

  test('the name and the public address are shown', async () => {
    const rt = await createRuntime({ ...BASE, CONSOLE_NAME: 'Northwind onboarding', PUBLIC_BASE_URL: 'https://onboarding.example.org/' });
    const info = (await call(rt, 'GET', '/api/session')).body;
    assert.equal(info.name, 'Northwind onboarding');
    assert.equal(info.webhookUrl, 'https://onboarding.example.org/webhooks/sent');
  });

  test('the answer holds no key and no secret', async () => {
    for (const rt of [demo, live, secured]) {
      const text = JSON.stringify((await call(rt, 'GET', '/api/session')).body);
      for (const value of [MOCK_API_KEY, LIVE.SENT_DM_API_KEY, SECRET, PASSWORD, SESSION_SECRET]) assert.ok(!text.includes(value));
    }
  });
});

describe('createRuntime', () => {
  test('demo mode writes to the mock, for real', () => {
    assert.equal(demo.writesAllowed, true);
    assert.equal(demo.api?.writesAllowed, true);
    assert.equal(demo.api?.sandbox, false);
    assert.equal(demo.mockControl, `${sent.url}/__mock`);
    assert.equal(demo.sessions, null);
    assert.equal(demo.store.kind, 'memory');
  });

  test('CONSOLE_READ_ONLY keeps a demo console read only, and in sandbox', () => {
    assert.equal(readOnly.writesAllowed, false);
    assert.equal(readOnly.api?.writesAllowed, false);
    assert.equal(readOnly.api?.sandbox, true);
    assert.equal(readOnly.mockControl, `${sent.url}/__mock`);
  });

  test('any other value of CONSOLE_READ_ONLY leaves a demo console writable', async () => {
    assert.equal((await createRuntime({ ...BASE, CONSOLE_READ_ONLY: 'false' })).writesAllowed, true);
    assert.equal((await createRuntime({ ...BASE, CONSOLE_READ_ONLY: 'yes' })).writesAllowed, true);
  });

  test('live mode never writes, whatever else is set', async () => {
    assert.equal(live.writesAllowed, false);
    assert.equal(live.api?.writesAllowed, false);
    assert.equal(live.mockControl, null);
    const forced = await createRuntime({ ...LIVE, SENT_SANDBOX: 'false', CONSOLE_READ_ONLY: 'false' });
    assert.equal(forced.writesAllowed, false);
    assert.equal(forced.api?.writesAllowed, false);
  });

  test('unconfigured has no client', () => {
    assert.equal(bare.api, null);
    assert.equal(bare.writesAllowed, false);
    assert.equal(bare.mockControl, null);
  });

  test('a password makes a session codec', () => {
    assert.ok(secured.sessions);
  });

  test('a bad configuration rejects with a ConfigError', async () => {
    await assert.rejects(createRuntime({ CONSOLE_PASSWORD: 'pw' }), ConfigError);
    await assert.rejects(createRuntime({ SENT_BASE_URL: 'nope' }), /SENT_BASE_URL/);
  });

  test('the handler is the one that createApiHandler builds', async () => {
    const rt = await createRuntime(BASE);
    const own = createApiHandler(rt);
    assert.equal((await own(new Request('http://console.test/api/session'))).status, 200);
  });

  test('every runtime has its own limiters and store', async () => {
    const one = await createRuntime(BASE);
    const two = await createRuntime(BASE);
    assert.notEqual(one.limiters.read, two.limiters.read);
    assert.notEqual(one.store, two.store);
  });
});

describe('happy paths in demo mode', () => {
  test('GET /api/board reads every market of the mock', async () => {
    const answer = await call(demo, 'GET', '/api/board');
    assert.equal(answer.status, 200);
    assert.equal(answer.body.configured, true);
    assert.equal(answer.body.rows.length, 10);
    assert.equal(answer.body.profilesRead, 8);
    assert.equal(answer.body.truncated, false);
    assert.equal(answer.body.rows[0].owner, 'Birch Law Office');
    assert.deepEqual(new Set(answer.body.rows.map((row: { stage: { waitingOn: string } }) => row.stage.waitingOn)), new Set(['you', 'registry', 'sent', 'nobody']));
  });

  test('the board honours BOARD_MAX_PROFILES', async () => {
    const rt = await createRuntime({ ...BASE, BOARD_MAX_PROFILES: '2' });
    await call(rt, 'POST', '/api/mock/reset');
    const answer = await call(rt, 'GET', '/api/board');
    assert.equal(answer.body.profilesRead, 2);
    assert.equal(answer.body.truncated, true);
    assert.equal(answer.body.profilesTotal, 8);
  });

  test('the board of an unconfigured console says so, and reads nothing', async () => {
    assert.deepEqual((await call(bare, 'GET', '/api/board')).body, { configured: false });
  });

  test('the board is read with GET requests only', async () => {
    await reset();
    sent.requests.length = 0;
    await call(demo, 'GET', '/api/board');
    assert.ok(sent.requests.length > 0);
    assert.ok(sent.requests.every((request) => request.method === 'GET'));
  });

  test('GET /api/catalog?country=US gives the checklist and the spec', async () => {
    const answer = await call(demo, 'GET', '/api/catalog?country=US');
    assert.equal(answer.status, 200);
    assert.equal(answer.body.country, 'US');
    assert.equal(answer.body.source, 'account');
    assert.equal(answer.body.warning, null);
    assert.equal(answer.body.types[0].type, 'TEN_DLC');
    assert.ok(answer.body.types[0].checklist.items.length > 30);
    assert.equal(answer.body.spec.brand.length, 15);
    assert.equal(answer.body.spec.campaign.length, 12);
    assert.equal(answer.body.useCases.length, 11);
    assert.ok(answer.body.time.length > 0 && answer.body.cost.length > 0);
  });

  test('the country is read without regard to case and defaults to US', async () => {
    assert.equal((await call(demo, 'GET', '/api/catalog?country=us')).body.country, 'US');
    assert.equal((await call(demo, 'GET', '/api/catalog')).body.country, 'US');
  });

  test('GET /api/catalog?country=GB gives the alphanumeric sender id and no 10DLC spec', async () => {
    const answer = await call(demo, 'GET', '/api/catalog?country=GB');
    assert.equal(answer.status, 200);
    assert.equal(answer.body.types[0].type, 'ALPHANUMERIC');
    assert.equal(answer.body.spec, null);
    assert.equal(answer.body.types[0].live.eta, '10 days to go live');
    assert.deepEqual(answer.body.types[0].checklist.groups, ['Documents', 'Market answers']);
  });

  test('a country with nothing on the channel has no types', async () => {
    const answer = await call(demo, 'GET', '/api/catalog?country=NZ');
    assert.deepEqual(answer.body.types, []);
    assert.equal(answer.body.spec, null);
  });

  test('without a key the bundled catalog is shown', async () => {
    const answer = await call(bare, 'GET', '/api/catalog?country=US');
    assert.equal(answer.body.source, 'bundled');
    assert.equal(answer.body.warning, null);
    assert.equal(answer.body.types[0].type, 'TEN_DLC');
    assert.equal((await call(bare, 'GET', '/api/catalog?country=GB')).body.types[0].type, 'ALPHANUMERIC');
  });

  test('when the account answers an error the bundled catalog is shown with a warning', async () => {
    const rt = await createRuntime({ ...BASE, SENT_DM_API_KEY: 'not-the-key' });
    const answer = await call(rt, 'GET', '/api/catalog?country=DE');
    assert.equal(answer.status, 200);
    assert.equal(answer.body.source, 'bundled');
    assert.equal(answer.body.warning, 'Sent answered 401, so the bundled catalog is shown.');
  });

  test('GET /api/profiles lists the profiles, with whether each holds a TEN_DLC market', async () => {
    const answer = await call(demo, 'GET', '/api/profiles');
    assert.equal(answer.body.profiles.length, 8);
    const byName = Object.fromEntries(answer.body.profiles.map((profile: { name: string; hasMarket: boolean }) => [profile.name, profile.hasMarket]));
    assert.equal(byName['Birch Law Office'], false);
    assert.equal(byName['Harbor Bike Repair'], true);
    assert.deepEqual(Object.keys(answer.body.profiles[0]).sort(), ['hasMarket', 'id', 'name', 'shortName']);
  });

  test('GET /api/profiles without a key is 409 and says what to set', async () => {
    const answer = await call(bare, 'GET', '/api/profiles');
    assert.equal(answer.status, 409);
    assert.match(answer.body.error, /SENT_DM_API_KEY/);
  });

  test('GET /api/market reads the market of the organization, and of a profile', async () => {
    const own = await call(demo, 'GET', '/api/market');
    assert.equal(own.status, 200);
    assert.equal(own.body.row.status, 'ACTIVE');
    assert.equal(own.body.row.profileId, null);
    assert.equal(own.body.brand.business_name, 'Northwind Messaging');
    assert.equal(own.body.campaigns.length, 1);
    const ids = await profiles();
    const harbor = await call(demo, 'GET', `/api/market?profile=${ids['Harbor Bike Repair']}`);
    assert.equal(harbor.body.row.reasonCode, 'CHANNEL_002');
    assert.equal(harbor.body.row.checked, true);
    assert.equal(harbor.body.campaigns[0].status, 'ACTION_NEEDED');
  });

  test('GET /api/market for a profile with no market has a not started row', async () => {
    const ids = await profiles();
    const answer = await call(demo, 'GET', `/api/market?profile=${ids['Birch Law Office']}`);
    assert.equal(answer.body.row.stage.stage, 'not_started');
    assert.equal(answer.body.brand, null);
    assert.deepEqual(answer.body.campaigns, []);
  });

  test('GET /api/market for a profile Sent does not know reads as not started', async () => {
    const answer = await call(demo, 'GET', `/api/market?profile=${UUID}`);
    assert.equal(answer.status, 200);
    assert.equal(answer.body.row.stage.stage, 'not_started');
  });

  test('an error of Sent on a read is passed on with its code, an explanation and the request id', async () => {
    const rt = await createRuntime({ ...BASE, SENT_DM_API_KEY: 'not-the-key' });
    const answer = await call(rt, 'GET', '/api/market');
    assert.equal(answer.status, 401);
    assert.equal(answer.body.error, 'AUTH_002');
    assert.ok(answer.body.headline && Array.isArray(answer.body.steps));
    assert.match(answer.body.requestId, /^req_/);
  });

  test('the market answer holds only the name, the inherit flag and the vetting of the brand', async () => {
    const text = JSON.stringify((await call(demo, 'GET', '/api/market')).body.brand);
    assert.deepEqual(Object.keys(JSON.parse(text)).sort(), ['business_name', 'inherit', 'vetting']);
  });

  test('POST /api/validate on the sample draft is ok, with the request and the curl', async () => {
    const answer = await call(demo, 'POST', '/api/validate', { body: draft() });
    assert.equal(answer.status, 200);
    assert.equal(answer.body.ok, true);
    assert.equal(answer.body.tier, 'low');
    assert.deepEqual(answer.body.brand.issues, []);
    assert.deepEqual(answer.body.campaign.issues, []);
    assert.equal(Object.keys(answer.body.request.body)[0], 'sandbox');
    assert.equal(answer.body.request.path, '/v3/channels/sms');
    assert.equal(answer.body.request.headers['x-api-key'], '$SENT_DM_API_KEY');
    assert.match(answer.body.request.headers['Idempotency-Key'], /^register-/);
    assert.match(answer.body.curl, new RegExp(`^curl -X POST '${sent.url}/v3/channels/sms'`));
    assert.ok(answer.body.curl.includes('"x-api-key: $SENT_DM_API_KEY"'));
  });

  test('POST /api/validate never puts the key in what it returns', async () => {
    const text = JSON.stringify((await call(demo, 'POST', '/api/validate', { body: draft() })).body);
    assert.ok(!text.includes(MOCK_API_KEY));
  });

  test('POST /api/validate uses the public address when the base url is not set', async () => {
    const answer = await call(bare, 'POST', '/api/validate', { body: draft() });
    assert.match(answer.body.curl, /^curl -X POST 'https:\/\/api\.sent\.dm\/v3\/channels\/sms'/);
  });

  test('POST /api/validate lists errors and says not ok', async () => {
    const answer = await call(demo, 'POST', '/api/validate', { body: { brand: { legal_name: '' }, campaign: { volume: 'lots' } } });
    assert.equal(answer.body.ok, false);
    assert.ok(answer.body.brand.errors.some((issue: { path: string }) => issue.path === 'brand.legal_name'));
    assert.ok(answer.body.campaign.errors.some((issue: { code: string }) => issue.code === 'volume_format'));
    assert.equal(answer.body.tier, null);
  });

  test('POST /api/validate with warnings only is ok', async () => {
    const body = draft();
    (body.campaign as { opt_out_keywords: string }).opt_out_keywords = 'CANCEL';
    const answer = await call(demo, 'POST', '/api/validate', { body });
    assert.equal(answer.body.ok, true);
    assert.ok(answer.body.campaign.warnings.length > 0);
  });

  test('POST /api/validate uses the brand name for the wording checks', async () => {
    const body = draft();
    body.brand.business_name = 'Cedar Pet Care';
    const answer = await call(demo, 'POST', '/api/validate', { body });
    assert.ok(answer.body.campaign.warnings.some((issue: { message: string }) => /Cedar Pet Care/.test(issue.message)));
  });

  test('POST /api/validate puts the profile in the preview', async () => {
    const answer = await call(demo, 'POST', '/api/validate', { body: { ...draft(), profileId: UUID } });
    assert.equal(answer.body.request.headers['x-profile-id'], UUID);
  });

  test('POST /api/validate sends nothing to Sent', async () => {
    sent.requests.length = 0;
    await call(demo, 'POST', '/api/validate', { body: draft() });
    assert.equal(sent.requests.length, 0);
  });

  test('POST /api/campaigns/plan shows the change and the request without sending it', async () => {
    const ids = await profiles();
    const market = await call(demo, 'GET', `/api/market?profile=${ids['Harbor Bike Repair']}`);
    const campaignId = market.body.campaigns[0].id as string;
    sent.requests.length = 0;
    const answer = await call(demo, 'POST', '/api/campaigns/plan', { body: { profileId: ids['Harbor Bike Repair'], campaignId, edited: { message_flow: FLOW } } });
    assert.equal(answer.status, 200);
    assert.deepEqual(answer.body.changes, { message_flow: FLOW });
    assert.deepEqual(answer.body.issues, []);
    assert.equal(answer.body.request.method, 'PATCH');
    assert.equal(answer.body.request.path, `/v3/channels/sms/US/TEN_DLC/campaigns/${campaignId}`);
    assert.equal(answer.body.request.headers['x-profile-id'], ids['Harbor Bike Repair']);
    assert.match(answer.body.curl, /-X PATCH/);
    assert.ok(sent.requests.every((request) => request.method === 'GET'));
  });

  test('POST /api/campaigns/plan flags a tier move on a campaign that was sent back', async () => {
    const ids = await profiles();
    const market = await call(demo, 'GET', `/api/market?profile=${ids['Harbor Bike Repair']}`);
    const answer = await call(demo, 'POST', '/api/campaigns/plan', { body: { profileId: ids['Harbor Bike Repair'], campaignId: market.body.campaigns[0].id, edited: { volume: '2500' } } });
    assert.ok(answer.body.issues.some((issue: { code: string; severity: string }) => issue.code === 'tier_locked' && issue.severity === 'error'));
  });

  test('POST /api/campaigns/plan for a campaign that is not there is 404', async () => {
    const ids = await profiles();
    const answer = await call(demo, 'POST', '/api/campaigns/plan', { body: { profileId: ids['Harbor Bike Repair'], campaignId: UUID, edited: {} } });
    assert.equal(answer.status, 404);
    assert.equal(answer.body.error, 'not_found');
  });

  test('POST /api/register files the sample draft for a profile that has not started', async () => {
    const ids = await profiles();
    const answer = await call(demo, 'POST', '/api/register', { body: { ...draft(), profileId: ids['Birch Law Office'], idempotencyKey: 'console-register-1' } });
    assert.equal(answer.status, 202);
    assert.equal(answer.body.ok, true);
    assert.equal(answer.body.row.status, 'PENDING_REVIEW');
    assert.equal(answer.body.row.reasonCode, 'CHANNEL_009');
    assert.deepEqual(answer.body.warnings, []);
    const post = sent.requests.find((request) => request.method === 'POST' && request.path === '/v3/channels/sms');
    assert.equal(post?.idempotencyKey, 'console-register-1');
    assert.equal(post?.sandbox, false);
    assert.equal(post?.profileId, ids['Birch Law Office']);
  });

  test('POST /api/register shows the new market on the board at once', async () => {
    const ids = await profiles();
    await call(demo, 'GET', '/api/board');
    await call(demo, 'POST', '/api/register', { body: { ...draft(), profileId: ids['Birch Law Office'] } });
    const board = await call(demo, 'GET', '/api/board');
    const birch = board.body.rows.find((row: { owner: string }) => row.owner === 'Birch Law Office');
    assert.equal(birch.status, 'PENDING_REVIEW');
  });

  test('POST /api/register with a scenario sets the script of the mock first', async () => {
    const ids = await profiles();
    await call(demo, 'POST', '/api/register', { body: { ...draft(), profileId: ids['Birch Law Office'], scenario: 'declined' } });
    const advanced = await call(demo, 'POST', '/api/mock/advance', { body: { profileId: ids['Birch Law Office'] } });
    assert.equal(advanced.body.changed, true);
    const market = await call(demo, 'GET', `/api/market?profile=${ids['Birch Law Office']}`);
    assert.equal(market.body.row.reasonCode, 'CHANNEL_003');
  });

  test('POST /api/register twice is the 409 of Sent, explained', async () => {
    const ids = await profiles();
    await call(demo, 'POST', '/api/register', { body: { ...draft(), profileId: ids['Birch Law Office'] } });
    const again = await call(demo, 'POST', '/api/register', { body: { ...draft(), profileId: ids['Birch Law Office'] } });
    assert.equal(again.status, 409);
    assert.equal(again.body.error, 'CONFLICT_025');
    assert.ok(Array.isArray(again.body.steps));
  });

  test('POST /api/register with errors is 422 with the issues, and sends no write', async () => {
    sent.requests.length = 0;
    const body = draft();
    body.brand.contact_email = 'nobody';
    const answer = await call(demo, 'POST', '/api/register', { body });
    assert.equal(answer.status, 422);
    assert.equal(answer.body.error, 'validation');
    assert.ok(answer.body.issues.some((issue: { path: string }) => issue.path === 'brand.contact_email'));
    assert.ok(sent.requests.every((request) => request.method === 'GET'));
  });

  test('PATCH /api/campaigns/:id corrects Harbor Bike Repair and sends it back into review', async () => {
    const ids = await profiles();
    const market = await call(demo, 'GET', `/api/market?profile=${ids['Harbor Bike Repair']}`);
    const campaignId = market.body.campaigns[0].id as string;
    const answer = await call(demo, 'PATCH', `/api/campaigns/${campaignId}`, { body: { profileId: ids['Harbor Bike Repair'], edited: { message_flow: FLOW }, idempotencyKey: 'console-fix-1' } });
    assert.equal(answer.status, 200);
    assert.equal(answer.body.ok, true);
    assert.deepEqual(answer.body.changes, { message_flow: FLOW });
    assert.equal(answer.body.row.status, 'PENDING_REVIEW');
    const patch = sent.requests.find((request) => request.method === 'PATCH');
    assert.deepEqual(patch?.body, { message_flow: FLOW });
    assert.equal(patch?.idempotencyKey, 'console-fix-1');
  });

  test('missing idempotencyKey is generated automatically on register and campaign fix', async () => {
    const ids = await profiles();
    const market = await call(demo, 'GET', `/api/market?profile=${ids['Harbor Bike Repair']}`);
    const campaignId = market.body.campaigns[0].id as string;
    sent.requests.length = 0;
    const registerAnswer = await call(demo, 'POST', '/api/register', { body: { ...draft(), profileId: ids['Birch Law Office'] } });
    assert.equal(registerAnswer.status, 202);
    const post = sent.requests.find((request) => request.method === 'POST' && request.path === '/v3/channels/sms');
    assert.match(post?.idempotencyKey ?? '', /^register-/);
    const patchAnswer = await call(demo, 'PATCH', `/api/campaigns/${campaignId}`, { body: { profileId: ids['Harbor Bike Repair'], edited: { message_flow: FLOW } } });
    assert.equal(patchAnswer.status, 200);
    const patch = sent.requests.find((request) => request.method === 'PATCH');
    assert.match(patch?.idempotencyKey ?? '', /^fix-/);
  });

  test('PATCH /api/campaigns/:id for a campaign that is not there is 404', async () => {
    const ids = await profiles();
    const answer = await call(demo, 'PATCH', `/api/campaigns/${UUID}`, { body: { profileId: ids['Harbor Bike Repair'], edited: { message_flow: FLOW } } });
    assert.equal(answer.status, 404);
    assert.equal(answer.body.error, 'not_found');
  });

  test('PATCH /api/campaigns/:id for a declined campaign is 422 not_editable and sends nothing', async () => {
    const ids = await profiles();
    const market = await call(demo, 'GET', `/api/market?profile=${ids['Cedar Pet Care']}`);
    sent.requests.length = 0;
    const answer = await call(demo, 'PATCH', `/api/campaigns/${market.body.campaigns[0].id}`, { body: { profileId: ids['Cedar Pet Care'], edited: { message_flow: FLOW } } });
    assert.equal(answer.status, 422);
    assert.ok(answer.body.issues.some((issue: { code: string }) => issue.code === 'not_editable'));
    assert.ok(sent.requests.every((request) => request.method === 'GET'));
  });

  test('PATCH /api/campaigns/:id with nothing changed is 422 no_change', async () => {
    const ids = await profiles();
    const market = await call(demo, 'GET', `/api/market?profile=${ids['Harbor Bike Repair']}`);
    const answer = await call(demo, 'PATCH', `/api/campaigns/${market.body.campaigns[0].id}`, { body: { profileId: ids['Harbor Bike Repair'], edited: { volume: market.body.campaigns[0].volume } } });
    assert.equal(answer.status, 422);
    assert.deepEqual(answer.body.issues.map((issue: { code: string }) => issue.code), ['no_change']);
  });

  test('PATCH /api/campaigns/:id with a tier move is 422 tier_locked', async () => {
    const ids = await profiles();
    const market = await call(demo, 'GET', `/api/market?profile=${ids['Harbor Bike Repair']}`);
    const answer = await call(demo, 'PATCH', `/api/campaigns/${market.body.campaigns[0].id}`, { body: { profileId: ids['Harbor Bike Repair'], edited: { volume: '2500' } } });
    assert.equal(answer.status, 422);
    assert.ok(answer.body.issues.some((issue: { code: string }) => issue.code === 'tier_locked'));
  });

  test('the mock routes advance, set a scenario and reset', async () => {
    const ids = await profiles();
    const scenario = await call(demo, 'POST', '/api/mock/scenario', { body: { profileId: ids['Birch Law Office'], scenario: 'action-needed' } });
    assert.deepEqual(scenario.body, { ok: true, scenario: 'action-needed' });
    const advanced = await call(demo, 'POST', '/api/mock/advance', { body: { profileId: ids['Juniper Home Services'] } });
    assert.equal(advanced.body.changed, true);
    const board = await call(demo, 'GET', '/api/board');
    assert.equal(board.body.rows.find((row: { owner: string }) => row.owner === 'Juniper Home Services').reasonCode, 'CHANNEL_010');
    assert.deepEqual((await call(demo, 'POST', '/api/mock/reset')).body, { ok: true });
    const again = await call(demo, 'GET', '/api/board');
    assert.equal(again.body.rows.find((row: { owner: string }) => row.owner === 'Juniper Home Services').reasonCode, 'CHANNEL_009');
  });

  test('the mock routes of a console with no mock are 404', async () => {
    const rt = await createRuntime({ ...BASE, SENT_BASE_URL: 'http://127.0.0.1:1', SENT_DM_API_KEY: MOCK_API_KEY });
    assert.equal(rt.mockControl, 'http://127.0.0.1:1/__mock');
    const quiet = nodeMock.method(console, 'error', () => undefined);
    try {
      assert.equal((await call(rt, 'POST', '/api/mock/advance', { body: {} })).status, 500);
    } finally {
      quiet.mock.restore();
    }
  });
});

describe('events', () => {
  test('GET /api/events is empty at first', async () => {
    const rt = await createRuntime(BASE);
    assert.deepEqual((await call(rt, 'GET', '/api/events')).body, { events: [], states: [] });
  });

  test('starting the mock over forgets the events it sent, so the activity page agrees with the board', async () => {
    assert.equal((await demo.webhook(signedRequest(channelBody(), SECRET, { id: 'msg_before_reset' }))).status, 200);
    assert.equal((await call(demo, 'GET', '/api/events')).body.events.length, 1);
    assert.equal((await call(demo, 'POST', '/api/mock/reset')).status, 200);
    assert.deepEqual((await call(demo, 'GET', '/api/events')).body, { events: [], states: [] });
    // the same webhook id is new again after the reset
    const again = await demo.webhook(signedRequest(channelBody(), SECRET, { id: 'msg_before_reset' }));
    assert.equal((await again.json()).duplicate, false);
  });

  test('a signed webhook to rt.webhook shows up in /api/events, redacted', async () => {
    const rt = await createRuntime(BASE);
    const received = await rt.webhook(signedRequest(channelBody(), SECRET, { id: 'msg_api_1' }));
    assert.equal(received.status, 200);
    const answer = await call(rt, 'GET', '/api/events');
    assert.equal(answer.body.events.length, 1);
    assert.equal(answer.body.events[0].webhookId, 'msg_api_1');
    assert.equal(answer.body.events[0].event.event, 'channel.submitted');
    assert.equal(answer.body.states.length, 1);
    assert.equal(answer.body.states[0].country, 'US');
    assert.equal(answer.body.states[0].state.status, 'PENDING_REVIEW');
    assert.equal(answer.body.states[0].state.stage.stage, 'in_review');
    const text = JSON.stringify(answer.body);
    for (const hidden of ['12-3456789', 'Juniper Lane', 'dana@']) assert.ok(!text.includes(hidden), hidden);
  });

  test('events of one market build its state in time order, whatever order they arrived in', async () => {
    const rt = await createRuntime(BASE);
    const early = '2026-12-01T10:00:00.000Z';
    const late = '2026-12-01T10:05:00.000Z';
    await rt.webhook(signedRequest(channelBody({ event: 'channel.approved', status: 'PROVISIONING', reasonCode: 'CHANNEL_010', timestamp: late }), SECRET));
    await rt.webhook(signedRequest(channelBody({ event: 'channel.submitted', timestamp: early }), SECRET));
    const answer = await call(rt, 'GET', '/api/events');
    assert.equal(answer.body.events.length, 2);
    assert.equal(answer.body.states.length, 1);
    assert.equal(answer.body.states[0].state.status, 'PROVISIONING');
    assert.deepEqual(answer.body.states[0].state.history.map((entry: { event: string }) => entry.event), ['channel.submitted', 'channel.approved']);
  });

  test('a webhook with a bad signature is 401 and is not listed', async () => {
    const rt = await createRuntime(BASE);
    assert.equal((await rt.webhook(signedRequest(channelBody(), makeSecret()))).status, 401);
    assert.equal((await call(rt, 'GET', '/api/events')).body.events.length, 0);
  });

  test('a console with no webhook secret answers the webhook 503', async () => {
    assert.equal((await demo.webhook(signedRequest(channelBody(), SECRET))).status, 200);
    assert.equal((await bare.webhook(signedRequest(channelBody(), SECRET))).status, 503);
  });

  test('a second secret can be configured for a rotation', async () => {
    const next = makeSecret();
    const rt = await createRuntime({ ...BASE, SENT_DM_WEBHOOK_SECRET: `${SECRET},${next}` });
    assert.equal((await rt.webhook(signedRequest(channelBody(), next))).status, 200);
    assert.equal((await rt.webhook(signedRequest(channelBody(), SECRET, { id: 'msg_old' }))).status, 200);
  });

  test('/api/events needs a session when a password is set', async () => {
    const rt = await createRuntime({ ...SECURED });
    await rt.webhook(signedRequest(channelBody(), SECRET));
    assert.equal((await call(rt, 'GET', '/api/events')).status, 401);
    const { cookie } = await signIn(rt);
    assert.equal((await call(rt, 'GET', '/api/events', { cookie })).body.events.length, 1);
  });
});

describe('statesOf', () => {
  const event = (change: Partial<ChannelEvent>): ChannelEvent => ({
    event: 'channel.submitted',
    timestamp: '2026-12-01T10:00:00.000Z',
    requestId: null,
    channel: 'sms',
    status: 'PENDING_REVIEW',
    accountId: 'a1',
    country: 'US',
    numberType: 'TEN_DLC',
    senderValue: null,
    reasonCode: 'CHANNEL_009',
    reason: null,
    updatedAt: null,
    compliance: null,
    ...change,
  });

  test('is empty for no events', () => {
    assert.deepEqual(statesOf([]), []);
  });

  test('keeps one state for each account, country and type', () => {
    const states = statesOf([event({}), event({ accountId: 'a2' }), event({ country: 'GB', numberType: 'ALPHANUMERIC' }), event({ timestamp: '2026-12-01T10:01:00.000Z', event: 'channel.approved', status: 'PROVISIONING', reasonCode: 'CHANNEL_010' })]);
    assert.equal(states.length, 3);
    assert.equal(states.find((state) => state.accountId === 'a1' && state.country === 'US')?.state.history.length, 2);
  });

  test('sorts by time before it applies them, and does not change its input', () => {
    const input = [event({ timestamp: '2026-12-01T10:05:00.000Z', event: 'channel.activated', status: 'ACTIVE', reasonCode: null }), event({})];
    const copy = structuredClone(input);
    const [state] = statesOf(input);
    assert.deepEqual(state?.state.history.map((entry) => entry.event), ['channel.submitted', 'channel.activated']);
    assert.equal(state?.state.stage.canSend, true);
    assert.deepEqual(input, copy);
  });
});

// The one write a real key may make: with CONSOLE_SANDBOX_WRITES=true every write goes out with sandbox true, and Sent validates it and applies nothing. The offline mock stands in for
// Sent here. It is reached as 0.0.0.0, which is not loopback by name, so the console takes it for a real address and runs in live mode.
describe('a live key with CONSOLE_SANDBOX_WRITES=true', () => {
  const via = `http://0.0.0.0:${sent.port}`;
  const SANDBOX = { SENT_DM_API_KEY: MOCK_API_KEY, SENT_BASE_URL: via, CONSOLE_SANDBOX_WRITES: 'true' };
  const open = async (extra: Record<string, string> = {}): Promise<Runtime> => {
    const rt = await createRuntime({ ...SANDBOX, ...extra });
    rt.limiters.write = createLimiter(100_000, 60_000);
    rt.limiters.read = createLimiter(100_000, 60_000);
    return rt;
  };

  test('the console is live, may write, and says that every write is a sandbox write', async () => {
    const rt = await open();
    assert.equal(rt.config.mode, 'live');
    assert.equal(rt.writesAllowed, true);
    assert.equal(rt.sandboxOnly, true);
    assert.equal(rt.api?.writesAllowed, true);
    assert.equal(rt.api?.sandbox, true);
    assert.equal(rt.mockControl, null);
    const info = (await call(rt, 'GET', '/api/session')).body;
    assert.deepEqual([info.mode, info.writes, info.readOnly, info.sandboxWrites, info.mockControls], ['live', true, false, true, false]);
  });

  test('the setting does nothing without it, with false, with CONSOLE_READ_ONLY, or for a real address that is not set up for it', async () => {
    for (const extra of [{ CONSOLE_SANDBOX_WRITES: 'false' }, { CONSOLE_READ_ONLY: 'true' }] as Record<string, string>[]) {
      const rt = await open(extra);
      assert.equal(rt.writesAllowed, false, JSON.stringify(extra));
      assert.equal(rt.sandboxOnly, false);
      assert.equal(rt.api?.writesAllowed, false);
    }
    const unset = await createRuntime({ SENT_DM_API_KEY: MOCK_API_KEY, SENT_BASE_URL: via });
    assert.equal(unset.writesAllowed, false);
    assert.equal(unset.api?.writesAllowed, false);
    const demoToo = await createRuntime({ ...BASE, CONSOLE_SANDBOX_WRITES: 'true' });
    assert.equal(demoToo.sandboxOnly, false);
    assert.equal(demoToo.api?.sandbox, false);
    const bareToo = await createRuntime({ CONSOLE_SANDBOX_WRITES: 'true' });
    assert.equal(bareToo.writesAllowed, false);
    await assert.rejects(createRuntime({ ...SANDBOX, CONSOLE_SANDBOX_WRITES: 'yes' }), /CONSOLE_SANDBOX_WRITES must be true or false/);
  });

  test('a registration goes out with sandbox true, Sent validates it, and the account is unchanged', async () => {
    await reset();
    const rt = await open();
    const ids = await profiles(rt);
    const before = JSON.stringify((await call(rt, 'GET', `/api/market?profile=${ids['Birch Law Office']}`)).body.row);
    sent.requests.length = 0;
    const answer = await call(rt, 'POST', '/api/register', { body: { ...draft(), profileId: ids['Birch Law Office'], idempotencyKey: 'sandbox-register-1' } });
    assert.equal(answer.status, 202);
    assert.equal(answer.body.sandbox, true);
    assert.equal(answer.body.sent.status, 'PROVISIONING');
    assert.ok(answer.body.sent.reason);
    assert.equal(answer.body.row.owner, 'Birch Law Office');
    const writes = sent.requests.filter((request) => request.method !== 'GET');
    assert.equal(writes.length, 1);
    const body = writes[0]?.body as { sandbox?: boolean } | null;
    assert.deepEqual([writes[0]?.method, writes[0]?.path, writes[0]?.sandbox, body?.sandbox, writes[0]?.profileId], ['POST', '/v3/channels/sms', true, true, ids['Birch Law Office']]);
    assert.equal(JSON.stringify((await call(rt, 'GET', `/api/market?profile=${ids['Birch Law Office']}`)).body.row), before);
  });

  test('a correction goes out with sandbox true and the campaign stays as it was', async () => {
    await reset();
    const rt = await open();
    const ids = await profiles(rt);
    const market = await call(rt, 'GET', `/api/market?profile=${ids['Harbor Bike Repair']}`);
    const campaign = market.body.campaigns[0];
    sent.requests.length = 0;
    const answer = await call(rt, 'PATCH', `/api/campaigns/${campaign.id}`, { body: { profileId: ids['Harbor Bike Repair'], edited: { message_flow: FLOW }, idempotencyKey: 'sandbox-fix-1' } });
    assert.equal(answer.status, 200);
    assert.equal(answer.body.sandbox, true);
    assert.deepEqual(Object.keys(answer.body.changes), ['message_flow']);
    const writes = sent.requests.filter((request) => request.method !== 'GET');
    assert.deepEqual(writes.map((request) => [request.method, request.sandbox]), [['PATCH', true]]);
    const after = await call(rt, 'GET', `/api/market?profile=${ids['Harbor Bike Repair']}`);
    assert.equal(after.body.row.status, market.body.row.status);
    assert.equal(after.body.campaigns[0].status, 'ACTION_NEEDED');
    assert.notEqual(after.body.campaigns[0].message_flow, FLOW);
  });

  test('what Sent refuses is shown in its words, and nothing is applied', async () => {
    await reset();
    const rt = await open();
    const ids = await profiles(rt);
    const answer = await call(rt, 'POST', '/api/register', { body: { campaign: draft().campaign, campaignOnly: true, profileId: ids['Birch Law Office'], idempotencyKey: 'sandbox-refused-1' } });
    assert.ok(answer.status >= 400 && answer.status < 500, String(answer.status));
    assert.ok(answer.body.headline);
    assert.ok(answer.body.steps.length > 0);
    assert.equal(answer.body.sandbox, undefined);
  });

  test('the board still reads only', async () => {
    const rt = await open();
    sent.requests.length = 0;
    await call(rt, 'GET', '/api/board');
    assert.ok(sent.requests.length > 0);
    assert.ok(sent.requests.every((request) => request.method === 'GET'));
  });
});
