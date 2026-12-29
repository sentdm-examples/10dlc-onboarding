import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, test } from 'node:test';

const ROOT = new URL('..', import.meta.url).pathname;

// A secret scanner reads `whsec_` followed by base64 as a real signing secret, so no file may hold one. Tests build theirs at run time.
const SECRET = /whsec_[A-Za-z0-9+/=]{8,}/;
// Every number in this repository is a fictional one: +1 212 555 xxxx.
const E164 = /\+\d{10,15}\b/g;
const FICTIONAL = /^\+1212555\d{4}$/;
// The country code of a handset that must never appear here. Built at run time, so that this file does not hold it either.
const FORBIDDEN_CODE = new RegExp(`\\+${'9'}${'1'}[\\s\\d-]`);
const BINARY = /\.(png|jpg|jpeg|gif|webp|woff2?|ico|svg|webm|mp4)$/;
const KEY_SHAPES = [/\bsk_(live|test)_[A-Za-z0-9]{8,}/, /\bsent_(live|test)_[A-Za-z0-9]{8,}/, /\bsk-[A-Za-z0-9]{20,}/, /\bghp_[A-Za-z0-9]{20,}/, /\bxox[bp]-[A-Za-z0-9-]{20,}/, /\bAKIA[0-9A-Z]{16}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];

const listed = (): string[] => execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], { cwd: ROOT, encoding: 'utf8' }).split('\0').filter((name) => name !== '' && existsSync(`${ROOT}${name}`));
const files = (): string[] => listed().filter((name) => !BINARY.test(name) && name !== 'package-lock.json');
const read = (name: string): string => readFileSync(`${ROOT}${name}`, 'utf8');
const where = (pattern: RegExp, names = files()): string[] => names.flatMap((name) => read(name).split('\n').flatMap((line, i) => (pattern.test(line) ? [`${name}:${i + 1}`] : [])));
const inside = (...folders: string[]): string[] => files().filter((name) => folders.some((folder) => name.startsWith(`${folder}/`)));
const code = (names: string[]): string[] => names.filter((name) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(name));

describe('what must never be in the tree', () => {
  test('the tree is listed, so the checks below read something', () => {
    const names = files();
    assert.ok(names.length > 40, `only ${names.length} files`);
    assert.ok(names.includes('src/sent-client.ts') && names.includes('package.json'));
    assert.ok(!names.some((name) => name.startsWith('node_modules/') || name.startsWith('dist/') || name.startsWith('.next/')));
  });

  test('no signing secret literal', () => {
    assert.deepEqual(where(SECRET), [], 'Build secrets at run time, for example makeSecret() in tests/helpers.ts');
  });

  test('the secret check does catch a secret', () => {
    assert.ok(SECRET.test(`${'whsec'}_${'A'.repeat(12)}`));
    assert.ok(!SECRET.test(`'${'whsec'}_' + 'A'`));
  });

  test('no phone number outside the fictional 555 range', () => {
    const found = files().flatMap((name) => (read(name).match(E164) ?? []).filter((number) => !FICTIONAL.test(number)).map((number) => `${name}: ${number}`));
    assert.deepEqual(found, []);
  });

  test('the number check does catch a real looking number', () => {
    const other = ['+1415', '5550123'].join('');
    assert.deepEqual(`call ${other} now`.match(E164)?.filter((number) => !FICTIONAL.test(number)), [other]);
    assert.deepEqual('call +12125550123 now'.match(E164)?.filter((number) => !FICTIONAL.test(number)), []);
  });

  test('no number with the forbidden country code', () => {
    assert.deepEqual(where(FORBIDDEN_CODE), []);
    assert.ok(FORBIDDEN_CODE.test(`+${'9'}${'1'} 98765`));
  });

  test('no key that looks like a Sent key or another provider key', () => {
    for (const shape of KEY_SHAPES) assert.deepEqual(where(shape), [], String(shape));
  });

  test('no .env file is tracked, and .env is ignored', () => {
    assert.deepEqual(listed().filter((name) => /(^|\/)\.env(\..*)?$/.test(name) && !name.endsWith('.example')), []);
    assert.match(read('.gitignore'), /^\.env$/m);
    assert.match(read('.gitignore'), /^!\.env\.example$/m);
  });

  test('no file for a database, a log or a build is tracked', () => {
    assert.deepEqual(listed().filter((name) => /\.(sqlite|db|log)$/.test(name) || name.startsWith('node_modules/') || name.startsWith('dist/') || name.startsWith('.next/')), []);
  });

  test('the key is named only in the library, the scripts, the tests, the docs, the app and the settings', () => {
    const allowed = /^(src\/|scripts\/|tests\/|e2e\/|docs\/|\.github\/|app\/|components\/|lib\/|README\.md|SECURITY\.md|AGENTS\.md|CONTRIBUTING\.md|\.env\.example|Dockerfile|render\.yaml)/;
    assert.deepEqual(files().filter((name) => !allowed.test(name) && read(name).includes('SENT_DM_API_KEY')), []);
  });
});

describe('the Sent SDK and the Sent address', () => {
  test('only src/sent-client.ts imports the Sent SDK, apart from the scripts and the tests', () => {
    const importing = code(files()).filter((name) => /(from|import\(|require\() ?['"]@sentdm\/sentdm(\/[^'"]*)?['"]/.test(read(name)));
    const outside = importing.filter((name) => !name.startsWith('tests/') && !name.startsWith('scripts/') && !name.startsWith('e2e/'));
    assert.deepEqual(outside, ['src/sent-client.ts']);
  });

  test('the app, the components and the client code never import the library client or the SDK', () => {
    const found = code(inside('app', 'components', 'lib')).filter((name) => /@sentdm\/sentdm|src\/sent-client|\/sent-client['"]/.test(read(name)));
    assert.deepEqual(found, []);
  });

  test('nothing in app, components, lib or src calls fetch against api.sent.dm', () => {
    const names = code(inside('app', 'components', 'lib', 'src'));
    assert.ok(names.length > 20);
    assert.deepEqual(where(/fetch\([^)]*api\.sent\.dm/, names), []);
    assert.deepEqual(where(/fetch\(\s*['"`]https?:\/\/(?!127\.0\.0\.1|localhost)/, names), []);
  });

  test('the only fetch in src goes to the control routes of the mock', () => {
    const lines = where(/\bfetch\(/, code(inside('src')));
    assert.ok(lines.length >= 1);
    assert.ok(lines.every((line) => line.startsWith('src/api.ts:')), lines.join(', '));
    const api = read('src/api.ts').split('\n').filter((line) => /\bfetch\(/.test(line));
    assert.ok(api.every((line) => line.includes('rt.mockControl')), api.join('\n'));
  });

  test('the address api.sent.dm appears only in the docs, the tests, the curl default and comments of the client', () => {
    const allowed = /^(docs\/|tests\/|e2e\/|README\.md|SECURITY\.md|AGENTS\.md|CONTRIBUTING\.md|src\/requests\.ts$|src\/sent-client\.ts$)/;
    assert.deepEqual(files().filter((name) => !allowed.test(name) && read(name).includes('api.sent.dm')), []);
  });

  test('in src/requests.ts the address is the default of the curl command and nothing else', () => {
    const lines = read('src/requests.ts').split('\n').filter((line) => line.includes('api.sent.dm'));
    assert.equal(lines.length, 1);
    assert.match(lines[0] as string, /baseUrl = 'https:\/\/api\.sent\.dm'/);
  });

  test('in src/sent-client.ts the address is only ever in a comment', () => {
    const lines = read('src/sent-client.ts').split('\n').filter((line) => line.includes('api.sent.dm'));
    assert.ok(lines.every((line) => /^\s*(\/\/|\*|\/\*)/.test(line)), lines.join('\n'));
  });

  test('the client passes a base url through and has no address of its own', () => {
    const text = read('src/sent-client.ts');
    assert.match(text, /baseURL: options\.baseUrl \?\? null/);
    assert.doesNotMatch(text, /new Sent\([^)]*https?:\/\//);
  });

  test('a client is read only unless the code says allowWrites', () => {
    const text = read('src/sent-client.ts');
    assert.match(text, /const writesAllowed = options\.allowWrites === true/);
    assert.match(text, /if \(!writesAllowed\) throw new WritesDisabledError/);
  });

  test('the runtime lets only the offline mock file, and a real key only sandbox write', () => {
    const runtime = read('src/runtime.ts');
    assert.match(runtime, /const sandboxOnly = config\.mode === 'live' && config\.sandboxWrites && !readOnly/);
    assert.match(runtime, /const writesAllowed = \(config\.mode === 'demo' && !readOnly\) \|\| sandboxOnly/);
    assert.match(runtime, /allowWrites: writesAllowed, sandbox: sandboxOnly \|\|/);
    assert.match(read('src/config.ts'), /isLoopbackUrl\(baseUrl\) \? 'demo' : 'live'/);
    assert.match(read('src/config.ts'), /sandboxWrites: sandboxWritesRaw === 'true'/);
  });

  test('a sandbox write must be confirmed by Sent with X-Sandbox: true', () => {
    const text = read('src/sent-client.ts');
    assert.match(text, /if \(sandbox && response\.headers\.get\('x-sandbox'\) !== 'true'\)/);
    assert.match(text, /SANDBOX_NOT_CONFIRMED/);
  });
});

describe('the page code writes text safely', () => {
  const names = (): string[] => code(inside('app', 'components', 'lib'));

  test('there is page code to check', () => {
    assert.ok(names().length >= 8, `only ${names().length} files`);
  });

  test('no innerHTML, dangerouslySetInnerHTML or eval anywhere in app, components or lib', () => {
    assert.deepEqual(where(/innerHTML|dangerouslySetInnerHTML|insertAdjacentHTML|document\.write|\beval\(|new Function\(/, names()), []);
  });

  test('the same patterns are not in src either', () => {
    assert.deepEqual(where(/innerHTML|dangerouslySetInnerHTML|\beval\(|new Function\(/, code(inside('src'))), []);
  });

  test('the key and the secrets are not read by client code', () => {
    const client = code(inside('components', 'lib/client')).filter((name) => read(name).includes("'use client'") || name.startsWith('lib/client/'));
    assert.deepEqual(where(/process\.env/, client), []);
  });

  test('the check does catch a use of innerHTML', () => {
    assert.ok(/innerHTML|dangerouslySetInnerHTML/.test('el.innerHTML = text'));
  });
});

describe('.env.example', () => {
  const parse = (text: string): Record<string, string> => {
    const env: Record<string, string> = {};
    for (const line of text.split('\n')) {
      if (/^\s*(#|$)/.test(line)) continue;
      const at = line.indexOf('=');
      assert.ok(at > 0, `not a setting: ${line}`);
      env[line.slice(0, at)] = line.slice(at + 1);
    }
    return env;
  };

  test('the values that must be filled in are empty, so nothing is ready to run with a stand in secret', () => {
    const env = parse(read('.env.example'));
    assert.equal(env.SENT_DM_API_KEY, '');
    assert.equal(env.SENT_DM_WEBHOOK_SECRET, '');
  });

  test('it holds no password and no session secret', () => {
    const env = parse(read('.env.example'));
    assert.ok(!env.CONSOLE_PASSWORD && !env.SESSION_SECRET);
  });

  test('every setting the code reads from the environment is explained in the file', () => {
    const text = read('.env.example');
    const sources = ['src/config.ts', 'src/runtime.ts'].map(read).join('\n');
    const names = new Set([...sources.matchAll(/\b(?:value\(|env\.)'?([A-Z][A-Z0-9_]{3,})/g)].map((m) => m[1] as string).filter((name) => name !== 'NODE_ENV' && !/^(VERCEL|RENDER)_/.test(name)));
    assert.ok(names.size >= 12, [...names].join(', '));
    for (const name of names) assert.ok(new RegExp(`^#?\\s*${name}=`, 'm').test(text), `${name} is not in .env.example`);
  });

  test('every setting of the file is read by the code', () => {
    const sources = [...listed().filter((name) => /^(src|app|lib|scripts)\/.+\.(ts|tsx)$/.test(name)), 'Dockerfile', 'render.yaml'].map(read).join('\n');
    const names = [...read('.env.example').matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1] as string);
    assert.ok(names.length >= 12);
    for (const name of names) assert.ok(sources.includes(name), `${name} is not used anywhere`);
  });
});

describe('package.json', () => {
  const pkg = JSON.parse(read('package.json')) as { name: string; scripts: Record<string, string>; dependencies: Record<string, string>; devDependencies: Record<string, string>; engines: { node: string }; license: string };

  test('is named tendlc-onboarding, MIT, and needs Node 22', () => {
    assert.equal(pkg.name, 'tendlc-onboarding');
    assert.equal(pkg.license, 'MIT');
    assert.match(pkg.engines.node, /22/);
  });

  test('npm test runs every test file one at a time', () => {
    assert.equal(pkg.scripts.test, 'tsx --test --test-concurrency=1 tests/*.test.ts');
  });

  test('check runs the typecheck, the lint, the prose lint, the tests and the audit', () => {
    for (const step of ['npm run typecheck', 'npm run lint', 'npm run lint:prose', 'npm test', 'npm run audit:deps']) assert.ok((pkg.scripts.check ?? '').includes(step), step);
  });

  test('the typecheck covers the library, the scripts, the tests and the e2e folder', () => {
    for (const part of ['tsc --noEmit', 'scripts/tsconfig.json', 'tests/tsconfig.json', 'e2e/tsconfig.json']) assert.ok(pkg.scripts.typecheck?.includes(part), part);
  });

  test('every file a script runs exists', () => {
    const missing = Object.entries(pkg.scripts).flatMap(([name, command]) => [...command.matchAll(/\b((?:scripts|e2e|tests)\/[\w./*-]+\.ts)\b/g)].map((m) => [name, m[1] as string] as const)).filter(([, path]) => !path.includes('*') && !existsSync(`${ROOT}${path}`));
    assert.deepEqual(missing, []);
  });

  test('the Sent SDK is the one dependency that talks to Sent, and the key is not a script argument', () => {
    assert.ok(pkg.dependencies['@sentdm/sentdm']);
    assert.doesNotMatch(JSON.stringify(pkg.scripts), /SENT_DM_API_KEY=|--api-key/);
  });

  test('a development tool is not a runtime dependency', () => {
    for (const name of ['tsx', 'typescript', '@biomejs/biome', '@playwright/test', '@axe-core/playwright']) assert.ok(!(name in pkg.dependencies), name);
  });
});

describe('the build and the deploy files', () => {
  test('the Dockerfile runs as an unprivileged user, checks /healthz and bakes in no secret', () => {
    const text = read('Dockerfile');
    assert.match(text, /^FROM node:22/m);
    assert.match(text, /^USER node$/m);
    assert.match(text, /^EXPOSE 3000$/m);
    assert.match(text, /\/healthz/);
    assert.doesNotMatch(text, /COPY[^\n]*\.env(\s|$)/);
    assert.doesNotMatch(text, /SENT_DM_API_KEY=|SENT_DM_WEBHOOK_SECRET=|CONSOLE_PASSWORD=|SESSION_SECRET=/);
  });

  test('.dockerignore keeps the environment files and git out of the context', () => {
    const lines = read('.dockerignore').split('\n');
    for (const entry of ['node_modules', '.env', '.env.*', '.git', '!.env.example']) assert.ok(lines.includes(entry), entry);
  });

  test('render.yaml builds the Dockerfile and sets no secret value', () => {
    const text = read('render.yaml');
    assert.match(text, /runtime: docker/);
    for (const name of ['SENT_DM_API_KEY', 'SENT_DM_WEBHOOK_SECRET', 'CONSOLE_PASSWORD', 'SESSION_SECRET']) {
      const block = new RegExp(`^( *)- key: ${name}\\n((?:\\1 {2}.+\\n)*)`, 'm').exec(text)?.[2] ?? '';
      assert.notEqual(block, '', `${name} is not in render.yaml`);
      assert.doesNotMatch(block, /^\s+value: ./m, `${name} has a value in render.yaml`);
    }
  });

  const workflows = listed().filter((name) => /^\.github\/workflows\/.+\.ya?ml$/.test(name));

  test('there are workflows', () => {
    assert.ok(workflows.length >= 3);
  });

  test('every workflow names its trigger and jobs and limits its permissions, with read access to the contents', () => {
    for (const name of workflows) {
      const text = read(name);
      assert.match(text, /^name: .+/m, name);
      assert.match(text, /^on:/m, name);
      assert.match(text, /^jobs:/m, name);
      assert.match(text, /^permissions:\n(?: {2}.+\n)*? {2}contents: read$/m, `${name} does not limit its permissions`);
      assert.doesNotMatch(text, /write-all/, name);
    }
  });

  test('no workflow uses a secret other than the token GitHub gives it', () => {
    for (const name of workflows) for (const m of read(name).matchAll(/secrets\.([A-Za-z_]+)/g)) assert.equal(m[1], 'GITHUB_TOKEN', `${name} uses secrets.${m[1]}`);
  });

  test('every npm script a workflow runs exists', () => {
    const scripts = (JSON.parse(read('package.json')) as { scripts: Record<string, string> }).scripts;
    for (const name of workflows) for (const m of read(name).matchAll(/npm run ([\w:.-]+)/g)) assert.ok(scripts[m[1] as string], `${name}: npm run ${m[1]}`);
  });

  test('the CI workflow has the six jobs build, e2e, docker, e2e-firefox, e2e-webkit and fresh-clone, and runs on Node 22', () => {
    const text = read('.github/workflows/ci.yml');
    for (const job of ['build', 'e2e', 'docker', 'e2e-firefox', 'e2e-webkit', 'fresh-clone']) assert.match(text, new RegExp(`^ {2}${job}:$`, 'm'), job);
    for (const step of ['npm run typecheck', 'npm run lint', 'npm run lint:prose', 'npm test', 'npm run build']) assert.ok(text.includes(step), step);
    assert.match(text, /node-version: 22/);
  });

  test('CI does not give the tests a real key', () => {
    assert.doesNotMatch(read('.github/workflows/ci.yml'), /SENT_DM_API_KEY: (?!\$\{\{)\S|secrets\.SENT/);
  });

  test('CodeQL leaves out the tests', () => {
    assert.match(read('.github/codeql/codeql-config.yml'), /paths-ignore:\n\s+- tests/);
  });

  test('files that run are executable or are run through an interpreter', () => {
    for (const name of listed().filter((n) => /\.sh$/.test(n))) assert.ok(statSync(`${ROOT}${name}`).mode & 0o100, `${name} is not executable`);
  });
});

describe('the prose check', () => {
  test('passes on the tree', () => {
    const out = execFileSync(`${ROOT}node_modules/.bin/tsx`, ['scripts/lint-prose.ts'], { cwd: ROOT, encoding: 'utf8' });
    assert.match(out, /Prose check passed/);
  });
});

describe('no other product is named', () => {
  // Names of other messaging products and vendors never appear in the tree. The list is built from parts so that this file does not hold them.
  const names = [['twi', 'lio'], ['tel', 'nyx'], ['vo', 'nage'], ['mes', 'sagebird'], ['pli', 'vo'], ['sin', 'ch'], ['ban', 'dwidth'], ['kap', 'so'], ['wa', 'crm'], ['sl', 'ack'], ['dis', 'cord'], ['tele', 'gram'], ['send', 'grid'], ['mail', 'gun'], ['info', 'bip'], ['nex', 'mo'], ['click', 'send'], ['zen', 'desk'], ['hub', 'spot'], ['inter', 'com']].map((parts) => parts.join(''));

  test('the tree has none of them', () => {
    const pattern = new RegExp(`\\b(${names.join('|')})\\b`, 'i');
    assert.deepEqual(where(pattern), []);
  });

  test('the check does catch one', () => {
    assert.ok(new RegExp(`\\b(${names.join('|')})\\b`, 'i').test(`use ${'twi'}${'lio'} here`));
  });

  test('the carriers are named by role, not by brand', () => {
    const carriers = new RegExp(`(${['AT', '&T'].join('')}|${['Veri', 'zon'].join('')}|${['T-', 'Mobile'].join('')})`);
    assert.deepEqual(where(carriers), []);
  });
});
