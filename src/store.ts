import type { ChannelEvent } from './types';

// Where the console keeps the `channel` webhooks it received. One interface with a memory store (one instance, lost on restart) and a Postgres store (shared by every
// instance, kept over a restart). `record` is the idempotency: a delivery is applied once however often Sent retries it, keyed by the `webhook-id` header, which
// is identical on every attempt at one event.

export interface StoredEvent {
  webhookId: string;
  receivedAt: string;
  event: ChannelEvent;
}

export interface EventStore {
  readonly kind: 'memory' | 'postgres';
  // True when the event is new, false when this webhook id was recorded before.
  record(webhookId: string, event: ChannelEvent, receivedAt: Date): Promise<boolean>;
  // Newest first.
  list(limit: number): Promise<StoredEvent[]>;
  // Forgets every event. Only the console's own reset of the offline mock uses it: the events then belong to registrations that no longer exist.
  clear(): Promise<void>;
  close(): Promise<void>;
}

const KEEP = 500;

export function createMemoryStore(): EventStore {
  const seen = new Set<string>();
  const events: StoredEvent[] = [];
  return {
    kind: 'memory',
    async record(webhookId, event, receivedAt) {
      if (seen.has(webhookId)) return false;
      seen.add(webhookId);
      events.unshift({ webhookId, receivedAt: receivedAt.toISOString(), event });
      if (events.length > KEEP) {
        const dropped = events.pop();
        if (dropped) seen.delete(dropped.webhookId);
      }
      return true;
    },
    async list(limit) {
      return events.slice(0, limit);
    },
    async clear() {
      seen.clear();
      events.length = 0;
    },
    async close() {},
  };
}
