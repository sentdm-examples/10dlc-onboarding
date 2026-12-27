import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, describe, test } from 'node:test';
import pg from 'pg';
import { createPostgresStore } from '../src/postgres-store';
import { createMemoryStore, type EventStore } from '../src/store';
import type { ChannelEvent } from '../src/types';

const event = (change: Partial<ChannelEvent> = {}): ChannelEvent => ({
  event: 'channel.submitted',
  timestamp: '2026-12-01T10:00:00.000Z',
  requestId: 'req_1',
  channel: 'sms',
  status: 'PENDING_REVIEW',
  accountId: null,
  country: 'US',
  numberType: 'TEN_DLC',
  senderValue: null,
  reasonCode: 'CHANNEL_009',
  reason: null,
  updatedAt: null,
  compliance: null,
  ...change,
});

const at = (minutes: number): Date => new Date(Date.parse('2026-12-01T10:00:00.000Z') + minutes * 60_000);

// The behaviour that both stores promise. The Postgres store is run through the same checks when a database is given.
function contract(name: string, open: () => Promise<EventStore>, skip: string | false = false): void {
  describe(name, { skip }, () => {
    test('records an event once for a webhook id', async () => {
      const store = await open();
      assert.equal(await store.record('w1', event(), at(0)), true);
      assert.equal(await store.record('w1', event({ event: 'channel.approved' }), at(1)), false);
      const listed = await store.list(10);
      assert.equal(listed.length, 1);
      assert.equal(listed[0]?.event.event, 'channel.submitted');
      await store.close();
    });

    test('lists the newest first', async () => {
      const store = await open();
      await store.record('w1', event({ event: 'channel.submitted' }), at(0));
      await store.record('w2', event({ event: 'channel.approved' }), at(1));
      await store.record('w3', event({ event: 'channel.activated' }), at(2));
      assert.deepEqual((await store.list(10)).map((entry) => entry.webhookId), ['w3', 'w2', 'w1']);
      await store.close();
    });

    test('list honours the limit', async () => {
      const store = await open();
      for (let i = 0; i < 5; i++) await store.record(`w${i}`, event(), at(i));
      assert.equal((await store.list(2)).length, 2);
      assert.equal((await store.list(0)).length, 0);
      await store.close();
    });

    test('keeps the received time as an ISO string and the whole event', async () => {
      const store = await open();
      const full = event({ senderValue: '+12125550100', reason: 'Words.', compliance: { brand: { business_name: 'Maple Street Dental', inherit: false } } });
      await store.record('w1', full, at(3));
      const [stored] = await store.list(1);
      assert.equal(stored?.receivedAt, at(3).toISOString());
      assert.deepEqual(stored?.event, full);
      await store.close();
    });

    test('an empty store lists nothing', async () => {
      const store = await open();
      assert.deepEqual(await store.list(10), []);
      await store.close();
    });

    test('clear forgets every event and every webhook id', async () => {
      const store = await open();
      await store.record('w1', event(), at(0));
      await store.record('w2', event(), at(1));
      await store.clear();
      assert.deepEqual(await store.list(10), []);
      assert.equal(await store.record('w1', event(), at(2)), true);
      await store.clear();
      await store.close();
    });
  });
}

contract('the memory store', async () => createMemoryStore());

describe('the memory store, on its own', () => {
  test('says what it is', () => {
    assert.equal(createMemoryStore().kind, 'memory');
  });

  test('each store has its own events', async () => {
    const one = createMemoryStore();
    const two = createMemoryStore();
    await one.record('w1', event(), at(0));
    assert.equal((await two.list(10)).length, 0);
    assert.equal(await two.record('w1', event(), at(0)), true);
  });

  test('keeps the newest 500 and forgets the id of an event it dropped', async () => {
    const store = createMemoryStore();
    for (let i = 0; i < 502; i++) assert.equal(await store.record(`w${i}`, event(), at(i)), true);
    const listed = await store.list(1000);
    assert.equal(listed.length, 500);
    assert.equal(listed[0]?.webhookId, 'w501');
    assert.equal(listed.at(-1)?.webhookId, 'w2');
    assert.equal(await store.record('w0', event(), at(1000)), true);
    assert.equal(await store.record('w501', event(), at(1001)), false);
  });

  test('exactly 500 events are all kept', async () => {
    const store = createMemoryStore();
    for (let i = 0; i < 500; i++) await store.record(`w${i}`, event(), at(i));
    assert.equal((await store.list(1000)).length, 500);
    assert.equal((await store.list(1000)).at(-1)?.webhookId, 'w0');
  });

  test('close can be called and the store keeps answering', async () => {
    const store = createMemoryStore();
    await store.record('w1', event(), at(0));
    await store.close();
    assert.equal((await store.list(10)).length, 1);
  });
});

// The Postgres store runs only when TEST_DATABASE_URL is set. It works in its own schema, which it drops when it is done, so it never touches another table.
const DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';
const skip = DATABASE_URL === '' ? 'Set TEST_DATABASE_URL to a Postgres database to run the Postgres store checks.' : false;
const SCHEMA = `tendlc_test_${randomUUID().replace(/-/g, '').slice(0, 12)}`;

// The store creates an unqualified table, so each connection is pointed at the test schema through the search_path option of the connection string.
const urlFor = (schema: string): string => {
  const url = new URL(DATABASE_URL);
  url.searchParams.set('options', `-c search_path=${schema}`);
  return url.toString();
};

const admin = skip ? null : new pg.Client({ connectionString: DATABASE_URL });
let ready = false;

async function schema(): Promise<void> {
  if (ready || !admin) return;
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${SCHEMA}`);
  ready = true;
}

const open = async (): Promise<EventStore> => {
  await schema();
  const store = await createPostgresStore(urlFor(SCHEMA));
  await admin?.query(`TRUNCATE ${SCHEMA}.channel_events`);
  return store;
};

after(async () => {
  if (!ready || !admin) return;
  await admin.query(`DROP SCHEMA ${SCHEMA} CASCADE`);
  const gone = await admin.query('SELECT 1 FROM information_schema.schemata WHERE schema_name = $1', [SCHEMA]);
  await admin.end();
  assert.equal(gone.rowCount, 0);
});

contract('the Postgres store keeps the same promises', open, skip);

describe('the Postgres store, on its own', { skip }, () => {
  test('says what it is, and starting twice on the same database works', async () => {
    const first = await open();
    const second = await createPostgresStore(urlFor(SCHEMA));
    assert.equal(first.kind, 'postgres');
    await first.close();
    await second.close();
  });

  test('two stores on one database share the events, and a retry at the second is a duplicate', async () => {
    const first = await open();
    const second = await createPostgresStore(urlFor(SCHEMA));
    assert.equal(await first.record('w1', event(), at(0)), true);
    assert.equal(await second.record('w1', event(), at(0)), false);
    assert.equal((await second.list(10)).length, 1);
    await first.close();
    await second.close();
  });

  test('the same id delivered to two stores at once is recorded once', async () => {
    const first = await open();
    const second = await createPostgresStore(urlFor(SCHEMA));
    const results = await Promise.all([first.record('race', event(), at(0)), second.record('race', event(), at(0)), first.record('race', event(), at(0)), second.record('race', event(), at(0))]);
    assert.deepEqual([...results].sort(), [false, false, false, true]);
    await first.close();
    await second.close();
  });

  test('keeps the newest 500', async () => {
    const store = await open();
    for (let i = 0; i < 503; i++) await store.record(`w${String(i).padStart(3, '0')}`, event(), at(i));
    const listed = await store.list(1000);
    assert.equal(listed.length, 500);
    assert.equal(listed[0]?.webhookId, 'w502');
    assert.equal(listed.at(-1)?.webhookId, 'w003');
    await store.close();
  });
});
