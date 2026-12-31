import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { isLoopbackUrl, loadConfig, mockControlUrl } from '../src/config';
import { ConfigError } from '../src/errors';
import { makeSecret } from './helpers';

const KEY = 'a_key_for_a_test_only';
const env = (values: Record<string, string> = {}): NodeJS.ProcessEnv => ({ ...values });
const problems = (values: Record<string, string>): string[] => {
  try {
    loadConfig(env(values));
  } catch (error) {
    assert.ok(error instanceof ConfigError, String(error));
    return error.message.split('\n');
  }
  throw new Error('loadConfig did not throw.');
};

describe('modes', () => {
  test('no key is unconfigured, whatever the address', () => {
    assert.equal(loadConfig(env()).mode, 'unconfigured');
    assert.equal(loadConfig(env({ SENT_BASE_URL: 'http://127.0.0.1:4710' })).mode, 'unconfigured');
    assert.equal(loadConfig(env({ SENT_DM_API_KEY: '   ' })).mode, 'unconfigured');
  });

  test('a key with a loopback address is demo', () => {
    for (const base of ['http://127.0.0.1:4710', 'http://localhost:4710', 'http://[::1]:4710', 'http://127.0.0.1']) {
      assert.equal(loadConfig(env({ SENT_DM_API_KEY: KEY, SENT_BASE_URL: base })).mode, 'demo', base);
    }
  });

  test('a key with no address is live', () => {
    const config = loadConfig(env({ SENT_DM_API_KEY: KEY }));
    assert.equal(config.mode, 'live');
    assert.equal(config.baseUrl, null);
  });

  test('a key with a public address is live', () => {
    assert.equal(loadConfig(env({ SENT_DM_API_KEY: KEY, SENT_BASE_URL: 'https://api.sent.dm' })).mode, 'live');
  });

  test('a host that only starts like a loopback name is live', () => {
    for (const base of ['http://127.0.0.1.example.org', 'http://localhost.example.org', 'http://127.0.0.2', 'http://0.0.0.0:4710']) {
      assert.equal(loadConfig(env({ SENT_DM_API_KEY: KEY, SENT_BASE_URL: base })).mode, 'live', base);
    }
  });

  test('the key is trimmed and kept', () => {
    assert.equal(loadConfig(env({ SENT_DM_API_KEY: `  ${KEY}\n` })).apiKey, KEY);
  });
});

describe('isLoopbackUrl', () => {
  test('true for the loopback names', () => {
    for (const url of ['http://localhost', 'http://localhost:3000/x', 'http://127.0.0.1:4710', 'https://127.0.0.1', 'http://[::1]:80']) assert.equal(isLoopbackUrl(url), true, url);
  });

  test('false for anything else, and for text that is not an address', () => {
    for (const url of ['https://api.sent.dm', 'http://example.org', 'localhost', '127.0.0.1', 'not a url', '', 'http://10.0.0.1', 'ftp://localhost', 'mailto:ops@example.com']) assert.equal(isLoopbackUrl(url), false, url);
    assert.equal(isLoopbackUrl(null), false);
    assert.equal(isLoopbackUrl(undefined), false);
  });
});

describe('problems', () => {
  test('a base url that is not an address', () => {
    assert.deepEqual(problems({ SENT_BASE_URL: 'sent' }), ['SENT_BASE_URL must be a full address such as http://127.0.0.1:4710.']);
  });

  test('a base url with a non-http scheme is refused', () => {
    const message = 'SENT_BASE_URL must be a full address such as http://127.0.0.1:4710.';
    for (const base of ['localhost:4710', 'mailto:ops@example.com', 'ftp://127.0.0.1:4710']) {
      assert.deepEqual(problems({ SENT_BASE_URL: base }), [message], base);
    }
    for (const base of ['http://127.0.0.1:4710', 'http://localhost:4710', 'https://api.sent.dm']) {
      assert.doesNotThrow(() => loadConfig(env({ SENT_BASE_URL: base })), base);
    }
  });

  test('SENT_SANDBOX must be true or false', () => {
    assert.deepEqual(problems({ SENT_SANDBOX: 'maybe' }), ['SENT_SANDBOX must be true or false.']);
  });

  test('SESSION_SECRET is needed with CONSOLE_PASSWORD, at 32 characters', () => {
    assert.deepEqual(problems({ CONSOLE_PASSWORD: 'pw' }), ['SESSION_SECRET must be at least 32 characters when CONSOLE_PASSWORD is set.']);
    assert.deepEqual(problems({ CONSOLE_PASSWORD: 'pw', SESSION_SECRET: 'a'.repeat(31) }), ['SESSION_SECRET must be at least 32 characters when CONSOLE_PASSWORD is set.']);
    const config = loadConfig(env({ CONSOLE_PASSWORD: 'pw', SESSION_SECRET: 'a'.repeat(32) }));
    assert.equal(config.consolePassword, 'pw');
  });

  test('a short SESSION_SECRET is fine without a password', () => {
    assert.equal(loadConfig(env({ SESSION_SECRET: 'short' })).sessionSecret, 'short');
  });

  test('BOARD_MAX_PROFILES is a whole number from 1 to 500', () => {
    for (const bad of ['0', '501', '1.5', 'many', '-1']) assert.deepEqual(problems({ BOARD_MAX_PROFILES: bad }), ['BOARD_MAX_PROFILES must be a whole number from 1 to 500.'], bad);
    assert.equal(loadConfig(env({ BOARD_MAX_PROFILES: '1' })).maxProfiles, 1);
    assert.equal(loadConfig(env({ BOARD_MAX_PROFILES: '500' })).maxProfiles, 500);
  });

  test('PUBLIC_BASE_URL has no path', () => {
    assert.match(problems({ PUBLIC_BASE_URL: 'https://example.org/console' })[0] ?? '', /PUBLIC_BASE_URL must be an address/);
    assert.match(problems({ PUBLIC_BASE_URL: 'example.org' })[0] ?? '', /PUBLIC_BASE_URL/);
  });

  test('CONSOLE_NAME has at most 60 characters', () => {
    assert.deepEqual(problems({ CONSOLE_NAME: 'x'.repeat(61) }), ['CONSOLE_NAME is longer than 60 characters.']);
    assert.equal(loadConfig(env({ CONSOLE_NAME: 'x'.repeat(60) })).consoleName.length, 60);
  });

  test('all problems are listed together, one for each line', () => {
    const found = problems({ SENT_BASE_URL: 'sent', SENT_SANDBOX: 'x', BOARD_MAX_PROFILES: '0', CONSOLE_PASSWORD: 'pw' });
    assert.equal(found.length, 4);
  });

  test('blank values count as not set', () => {
    const config = loadConfig(env({ SENT_BASE_URL: '  ', SENT_SANDBOX: '', BOARD_MAX_PROFILES: ' ', PUBLIC_BASE_URL: '', CONSOLE_NAME: '   ' }));
    assert.equal(config.baseUrl, null);
    assert.equal(config.sandbox, true);
    assert.equal(config.maxProfiles, 50);
    assert.equal(config.publicBaseUrl, '');
    assert.equal(config.consoleName, '10DLC onboarding');
  });
});

describe('the other settings', () => {
  test('defaults', () => {
    assert.deepEqual(loadConfig(env()), {
      mode: 'unconfigured',
      apiKey: '',
      baseUrl: null,
      sandbox: true,
      sandboxWrites: false,
      webhookSecrets: [],
      databaseUrl: '',
      consolePassword: '',
      sessionSecret: '',
      trustProxy: false,
      publicBaseUrl: '',
      maxProfiles: 50,
      consoleName: '10DLC onboarding',
    });
  });

  test('sandbox is on unless SENT_SANDBOX is false', () => {
    assert.equal(loadConfig(env({ SENT_SANDBOX: 'true' })).sandbox, true);
    assert.equal(loadConfig(env({ SENT_SANDBOX: 'false' })).sandbox, false);
  });

  test('webhook secrets are a comma list, trimmed, without blanks', () => {
    const one = makeSecret();
    const two = makeSecret();
    assert.deepEqual(loadConfig(env({ SENT_DM_WEBHOOK_SECRET: ` ${one} , ,${two},` })).webhookSecrets, [one, two]);
    assert.deepEqual(loadConfig(env({ SENT_DM_WEBHOOK_SECRET: one })).webhookSecrets, [one]);
    assert.deepEqual(loadConfig(env({ SENT_DM_WEBHOOK_SECRET: ' , ' })).webhookSecrets, []);
  });

  test('the database url comes from DATABASE_URL, then POSTGRES_URL', () => {
    assert.equal(loadConfig(env({ DATABASE_URL: 'postgres://a', POSTGRES_URL: 'postgres://b' })).databaseUrl, 'postgres://a');
    assert.equal(loadConfig(env({ POSTGRES_URL: 'postgres://b' })).databaseUrl, 'postgres://b');
  });

  test('the public address loses its trailing slashes', () => {
    assert.equal(loadConfig(env({ PUBLIC_BASE_URL: 'https://onboarding.example.org///' })).publicBaseUrl, 'https://onboarding.example.org');
  });

  test('the public address falls back to Vercel, then Render', () => {
    assert.equal(loadConfig(env({ VERCEL_PROJECT_PRODUCTION_URL: 'tendlc.example.org' })).publicBaseUrl, 'https://tendlc.example.org');
    assert.equal(loadConfig(env({ RENDER_EXTERNAL_URL: 'https://tendlc.example.net' })).publicBaseUrl, 'https://tendlc.example.net');
    assert.equal(loadConfig(env({ PUBLIC_BASE_URL: 'https://own.example.org', VERCEL_PROJECT_PRODUCTION_URL: 'v.example.org', RENDER_EXTERNAL_URL: 'https://r.example.org' })).publicBaseUrl, 'https://own.example.org');
    assert.equal(loadConfig(env({ VERCEL_PROJECT_PRODUCTION_URL: 'v.example.org', RENDER_EXTERNAL_URL: 'https://r.example.org' })).publicBaseUrl, 'https://v.example.org');
  });

  test('a port is allowed in the public address', () => {
    assert.equal(loadConfig(env({ PUBLIC_BASE_URL: 'http://localhost:3000' })).publicBaseUrl, 'http://localhost:3000');
  });
});

describe('TRUST_PROXY', () => {
  const trust = (value?: string) => loadConfig(env(value === undefined ? {} : { TRUST_PROXY: value })).trustProxy;

  test('a whole number is a count of proxies', () => {
    assert.equal(trust('1'), 1);
    assert.equal(trust('2'), 2);
    assert.equal(trust('0'), 0);
    assert.equal(trust('10'), 10);
  });

  test('true is true', () => {
    assert.equal(trust('true'), true);
  });

  test('nothing, false and anything else is false', () => {
    for (const value of [undefined, '', 'false', 'yes', '1.5', '-1', 'one', 'TRUE', ' ']) assert.equal(trust(value), false, String(value));
  });

  test('is trimmed', () => {
    assert.equal(trust(' 2 '), 2);
  });
});

describe('mockControlUrl', () => {
  test('is the control path of the mock in demo mode', () => {
    const config = loadConfig(env({ SENT_DM_API_KEY: KEY, SENT_BASE_URL: 'http://127.0.0.1:4710' }));
    assert.equal(mockControlUrl(config), 'http://127.0.0.1:4710/__mock');
  });

  test('trailing slashes are removed first', () => {
    const config = loadConfig(env({ SENT_DM_API_KEY: KEY, SENT_BASE_URL: 'http://127.0.0.1:4710//' }));
    assert.equal(mockControlUrl(config), 'http://127.0.0.1:4710/__mock');
  });

  test('is null in live and unconfigured mode', () => {
    assert.equal(mockControlUrl(loadConfig(env({ SENT_DM_API_KEY: KEY, SENT_BASE_URL: 'https://api.sent.dm' }))), null);
    assert.equal(mockControlUrl(loadConfig(env({ SENT_DM_API_KEY: KEY }))), null);
    assert.equal(mockControlUrl(loadConfig(env({ SENT_BASE_URL: 'http://127.0.0.1:4710' }))), null);
  });

  test('only a loopback address can be the mock', () => {
    assert.equal(mockControlUrl({ mode: 'live', baseUrl: 'http://127.0.0.1:4710' }), null);
    assert.equal(mockControlUrl({ mode: 'demo', baseUrl: null }), null);
  });
});
