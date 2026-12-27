import pg from 'pg';
import type { EventStore, StoredEvent } from './store';
import type { ChannelEvent } from './types';

// The Postgres store of channel events. The schema is created under a transaction scoped advisory lock, because a session scoped lock leaks behind a pooled address
// such as Neon's and would hang every start. Statements are idempotent, so a restart on an existing database works.

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS channel_events (
    webhook_id text PRIMARY KEY,
    received_at timestamptz NOT NULL,
    event jsonb NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS channel_events_received_at ON channel_events (received_at DESC)',
];

const LOCK_KEY = 7_310_414;
const KEEP = 500;

export async function createPostgresStore(connectionString: string): Promise<EventStore> {
  const pool = new pg.Pool({ connectionString, max: 4, ssl: /sslmode=(require|verify)/.test(connectionString) ? { rejectUnauthorized: false } : undefined });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [LOCK_KEY]);
    for (const statement of SCHEMA) await client.query(statement);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return {
    kind: 'postgres',
    async record(webhookId, event, receivedAt) {
      const done = await pool.query('INSERT INTO channel_events (webhook_id, received_at, event) VALUES ($1, $2, $3) ON CONFLICT (webhook_id) DO NOTHING', [webhookId, receivedAt, JSON.stringify(event)]);
      if ((done.rowCount ?? 0) === 0) return false;
      await pool.query('DELETE FROM channel_events WHERE webhook_id IN (SELECT webhook_id FROM channel_events ORDER BY received_at DESC OFFSET $1)', [KEEP]);
      return true;
    },
    async list(limit) {
      const rows = await pool.query<{ webhook_id: string; received_at: Date; event: ChannelEvent }>('SELECT webhook_id, received_at, event FROM channel_events ORDER BY received_at DESC LIMIT $1', [limit]);
      return rows.rows.map((row): StoredEvent => ({ webhookId: row.webhook_id, receivedAt: row.received_at.toISOString(), event: row.event }));
    },
    async clear() {
      await pool.query('DELETE FROM channel_events');
    },
    async close() {
      await pool.end();
    },
  };
}
