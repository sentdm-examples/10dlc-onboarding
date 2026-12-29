import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { parse } from 'yaml';

// The deploy files cannot be run in a test, so these pin what the hosts read: the Render blueprint, the Dockerfile that Render builds, vercel.json, .env.example and the
// two buttons of the README. The blueprint was also validated against Render's published JSON schema, https://render.com/schema/render.yaml.json, with 0 errors.

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

interface EnvVar {
  key: string;
  value?: string;
  sync?: boolean;
  generateValue?: boolean;
  fromDatabase?: { name: string; property: string };
}
interface Blueprint {
  databases: { name: string; plan: string; ipAllowList?: unknown[] }[];
  services: { type: string; name: string; runtime: string; plan: string; healthCheckPath: string; disk?: unknown; envVars: EnvVar[] }[];
}

const blueprint = parse(read('render.yaml')) as Blueprint;
const service = blueprint.services[0] as Blueprint['services'][number];
const env = (key: string) => service.envVars.find((entry) => entry.key === key);

// Plan ids that Render's Blueprint docs and schema list for a web service and for a database, without the free plans.
const WEB_PLANS = ['0.5c-512mb', '1c-2g', '2c-4g', '2c-8g', '2c-16g', '4c-8g', '4c-16g', '4c-32g', '8c-16g', '8c-32g', '8c-64g'];
const DATABASE_PLANS = ['0.1c-256mb', '0.5c-1g', '1c-2g', '1c-4g', '2c-4g', '2c-8g', '2c-16g', '4c-16g', '4c-32g', '8c-32g', '8c-64g'];

test('the blueprint is one Docker web service with the health check the app serves', () => {
  assert.equal(blueprint.services.length, 1);
  assert.equal(service.type, 'web');
  assert.equal(service.runtime, 'docker');
  assert.equal(service.healthCheckPath, '/healthz');
  assert.ok(existsSync(new URL('../app/healthz/route.ts', import.meta.url)));
  assert.equal(service.disk, undefined, 'Postgres holds the data, so no disk');
});

test('the plans are paid plans that exist, because a free database expires and a free web service sleeps', () => {
  assert.ok(WEB_PLANS.includes(service.plan), service.plan);
  assert.equal(blueprint.databases.length, 1);
  assert.ok(DATABASE_PLANS.includes((blueprint.databases[0] as Blueprint['databases'][number]).plan));
  assert.notEqual(service.plan, 'free');
});

test('the database is reached over the private network and its address is DATABASE_URL', () => {
  const database = blueprint.databases[0] as Blueprint['databases'][number];
  assert.deepEqual(database.ipAllowList, []);
  assert.deepEqual(env('DATABASE_URL')?.fromDatabase, { name: database.name, property: 'connectionString' });
});

test('the secrets are asked for or generated and never written into the file', () => {
  for (const key of ['SENT_DM_API_KEY', 'SENT_DM_WEBHOOK_SECRET', 'CONSOLE_PASSWORD']) {
    assert.equal(env(key)?.sync, false, key);
    assert.equal(env(key)?.value, undefined, key);
  }
  assert.equal(env('SESSION_SECRET')?.generateValue, true);
  assert.equal(env('SESSION_SECRET')?.value, undefined);
});

test('a first deploy has sandbox on, sits behind one proxy and uses the port the image listens on', () => {
  assert.equal(env('SENT_SANDBOX')?.value, 'true');
  assert.equal(env('TRUST_PROXY')?.value, '1');
  const docker = read('Dockerfile');
  const imagePort = /^\s+PORT=(\d+)/m.exec(docker)?.[1];
  assert.ok(imagePort);
  assert.equal(env('PORT')?.value, imagePort);
  assert.match(docker, new RegExp(`EXPOSE ${imagePort}`));
});

test('PUBLIC_BASE_URL is left to the app, which reads RENDER_EXTERNAL_URL', () => {
  assert.equal(env('PUBLIC_BASE_URL'), undefined);
  assert.match(read('src/config.ts'), /RENDER_EXTERNAL_URL/);
});

test('every variable of the blueprint is one the app reads', () => {
  const source = read('src/config.ts');
  // PORT is read by the Next.js server itself.
  for (const { key } of service.envVars) if (key !== 'PORT') assert.ok(source.includes(`'${key}'`), key);
});

test('.env.example lists every variable that src/config.ts reads, and its secrets are empty', () => {
  const source = read('src/config.ts');
  const example = read('.env.example');
  const names = new Set([...source.matchAll(/value\('([A-Z][A-Z0-9_]+)'\)/g)].map((match) => match[1] as string));
  for (const name of ['SENT_DM_API_KEY', 'SENT_DM_WEBHOOK_SECRET', 'SENT_SANDBOX', 'RENDER_EXTERNAL_URL', 'POSTGRES_URL', 'VERCEL_PROJECT_PRODUCTION_URL']) assert.ok(names.has(name), `${name} is no longer read: fix this test`);
  // Variables the hosts set for the app are not settings to copy into .env.
  const setByHosts = new Set(['VERCEL_PROJECT_PRODUCTION_URL', 'RENDER_EXTERNAL_URL']);
  for (const name of names) if (!setByHosts.has(name)) assert.match(example, new RegExp(`^#? ?${name}=`, 'm'), `${name} is missing from .env.example`);
  assert.match(example, /^SENT_DM_API_KEY=$/m);
  assert.match(example, /^SENT_DM_WEBHOOK_SECRET=$/m);
});

test('the Dockerfile makes /app readable for the node user, runs as it and checks /healthz', () => {
  const docker = read('Dockerfile');
  assert.match(docker, /^FROM node:22/m);
  assert.match(docker, /chmod -R a\+rX \/app/);
  assert.match(docker, /^USER node$/m);
  assert.match(docker, /HEALTHCHECK[^\n]*\/healthz/);
  assert.ok(docker.indexOf('chmod -R a+rX /app') > docker.lastIndexOf('COPY '), 'the chmod has to come after the last COPY');
});

test('only the Docker build makes the standalone output, so `next start` and the browser suite do not print its warning', () => {
  const docker = read('Dockerfile');
  const build = docker.slice(0, docker.indexOf('FROM node:22-slim\n'));
  assert.match(build, /NEXT_STANDALONE=1/);
  assert.ok(build.indexOf('NEXT_STANDALONE=1') < build.indexOf('RUN npm run build'), 'the variable has to be set before the build');
  assert.match(docker, /COPY --from=build \/app\/\.next\/standalone/);
  assert.match(read('next.config.ts'), /output: process\.env\.NEXT_STANDALONE === '1' \? 'standalone' : undefined/);
});

test('vercel.json names Next.js as the framework, because render.yaml makes the Vercel CLI pick the services preset, and has no functions key', () => {
  const vercel = JSON.parse(read('vercel.json')) as Record<string, unknown>;
  assert.ok(existsSync(new URL('../render.yaml', import.meta.url)));
  assert.equal(vercel.framework, 'nextjs');
  assert.equal('functions' in vercel, false);
  assert.equal('services' in vercel, false);
  assert.deepEqual(vercel.regions, ['iad1']);
});

test('the upload and the image leave out environment files, tests and git', () => {
  for (const file of ['.vercelignore', '.dockerignore']) {
    const lines = read(file).split('\n');
    for (const entry of ['.env', '.env.*', '!.env.example', 'node_modules', '.next']) assert.ok(lines.includes(entry), `${file}: ${entry}`);
  }
  assert.ok(read('.dockerignore').split('\n').includes('.git'));
});

// The README is written after the deploy files, so these checks wait for it.
const REPOSITORY = 'https://github.com/sentdm-examples/10dlc-onboarding';
const hasReadme = existsSync(new URL('../README.md', import.meta.url)) && read('README.md').split('\n').length > 20;
const skip = hasReadme ? false : 'README.md is not written yet, so its deploy buttons cannot be checked';
const readme = hasReadme ? read('README.md') : '';
const hrefs = [...readme.matchAll(/<a href="(https:\/\/(?:render\.com|vercel\.com)[^"]+)"/g)].map((match) => match[1] as string);
const vercelButton = () => new URL(hrefs.find((href) => href.startsWith('https://vercel.com/new/clone')) as string);

test('the README has one Render button and one Vercel button, both for this repository', { skip }, () => {
  assert.equal(hrefs.length, 2);
  assert.equal(
    hrefs.find((href) => href.startsWith('https://render.com/deploy')),
    `https://render.com/deploy?repo=${REPOSITORY}`,
  );
  const vercel = vercelButton();
  assert.equal(vercel.searchParams.get('repository-url'), REPOSITORY);
  assert.equal(vercel.searchParams.get('project-name'), '10dlc-onboarding');
  assert.equal(vercel.searchParams.get('repository-name'), '10dlc-onboarding');
  assert.match(readme, /<img src="https:\/\/render\.com\/images\/deploy-to-render-button\.svg" alt="Deploy to Render" height="32">/);
  assert.match(readme, /<img src="https:\/\/vercel\.com\/button" alt="Deploy with Vercel" height="32">/);
});

test('the Vercel button asks for what the app needs first and gets Postgres from the Neon integration', { skip }, () => {
  const url = vercelButton();
  const asked = (url.searchParams.get('env') ?? '').split(',');
  assert.deepEqual(asked, ['SENT_DM_API_KEY', 'CONSOLE_PASSWORD', 'SESSION_SECRET', 'SENT_SANDBOX']);
  assert.ok(!asked.includes('SENT_DM_WEBHOOK_SECRET'), 'the webhook secret exists only after the first deploy');
  assert.ok(!asked.includes('DATABASE_URL'), 'the Neon integration provides the database address');
  const source = read('src/config.ts');
  for (const key of asked) assert.ok(source.includes(`'${key}'`), key);
  assert.match(source, /POSTGRES_URL/);
  assert.deepEqual(JSON.parse(url.searchParams.get('stores') ?? '[]'), [{ type: 'integration', integrationSlug: 'neon', productSlug: 'neon' }]);
  assert.ok((url.searchParams.get('envDescription') ?? '').length > 40);
});

test('the env link of the Vercel button points at a heading that exists', { skip }, () => {
  const link = new URL(vercelButton().searchParams.get('envLink') as string);
  assert.equal(link.origin + link.pathname, `${REPOSITORY}/blob/main/docs/going-live.md`);
  assert.match(read('docs/going-live.md'), new RegExp(`^### ${link.hash.slice(1)}$`, 'im'));
});

test('no deploy file and no button turns on CONSOLE_SANDBOX_WRITES, and .env.example has it commented out', () => {
  for (const name of ['render.yaml', 'vercel.json', 'Dockerfile']) assert.ok(!read(name).includes('CONSOLE_SANDBOX_WRITES'), name);
  const buttons = read('README.md').match(/https:\/\/(?:render|vercel)\.com\/[^")\s]+/g) ?? [];
  assert.ok(buttons.length >= 2);
  for (const link of buttons) assert.ok(!decodeURIComponent(link).includes('CONSOLE_SANDBOX_WRITES'), link);
  assert.match(read('.env.example'), /^# CONSOLE_SANDBOX_WRITES=false$/m);
  assert.doesNotMatch(read('.env.example'), /^CONSOLE_SANDBOX_WRITES=/m);
});
