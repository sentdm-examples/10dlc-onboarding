'use client';

import { Pill, StagePill, StatusPill } from '@/components/Pill';
import { api } from '@/lib/client/api';
import { dateTime } from '@/lib/client/format';
import { useLoad } from '@/lib/client/hooks';
import { useSession } from '@/lib/client/session';
import type { EventState } from '@/src/api';
import { EVENT_INFO } from '@/src/lifecycle';
import type { StoredEvent } from '@/src/store';

interface Answer {
  events: StoredEvent[];
  states: EventState[];
}

const short = (id: string | null): string => (id ? `${id.slice(0, 8)}` : 'organization');

export function ActivityView() {
  const { session } = useSession();
  const events = useLoad(() => api<Answer>('/api/events'), 10_000);
  const data = events.data;

  return (
    <div className="band pad stack">
      <div className="head">
        <div>
          <p className="eyebrow">Activity</p>
          <h1>Status changes Sent reported</h1>
          <p className="lede">Sent posts a signed channel event each time a market moves: filed, changes requested, approved, rejected, live or stopped. Each one is checked, kept once and shown here.</p>
        </div>
      </div>

      <section className="card stack" aria-labelledby="hook-title">
        <h2 id="hook-title">The webhook</h2>
        {session?.webhookConfigured ? (
          <p>
            Events are accepted at <code>{session.webhookUrl ?? '/webhooks/sent'}</code>. They are stored in {session.store === 'postgres' ? 'Postgres' : 'memory'}.
          </p>
        ) : (
          <p>
            No signing secret is set, so the webhook answers 503. Register a webhook for <code>{session?.webhookUrl ?? 'https://your-host/webhooks/sent'}</code> with <code>npm run setup:webhook</code> and put its secret in <code>SENT_DM_WEBHOOK_SECRET</code>. The board still follows the market by polling.
          </p>
        )}
      </section>

      {events.error && (
        <p role="alert" className="notice bad">
          {events.error}
        </p>
      )}

      {data && data.states.length > 0 && (
        <section aria-labelledby="now-title" className="stack">
          <h2 id="now-title">Where each market stands after its events</h2>
          <ul className="plain rows">
            {data.states.map((entry) => (
              <li key={`${entry.accountId}-${entry.country}-${entry.numberType}`} className="row-card" data-testid="event-state">
                <header>
                  <div>
                    <h3>
                      {entry.country} {entry.numberType}
                    </h3>
                    <p className="muted">Account {short(entry.accountId)}</p>
                  </div>
                  <div className="pills">
                    <StatusPill status={entry.state.status} testId="state-status" />
                    <StagePill stage={entry.state.stage.stage} label={entry.state.stage.label} />
                  </div>
                </header>
                {entry.state.reason && <p className="quote">{entry.state.reason}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="log-title" className="stack">
        <h2 id="log-title">Events, newest first</h2>
        {data && data.events.length === 0 && <p className="muted" data-testid="no-events">No event has arrived yet.</p>}
        {data && data.events.length > 0 && (
          // biome-ignore lint/a11y/noNoninteractiveTabindex: a table that scrolls sideways at phone width must be reachable by keyboard
          // biome-ignore lint/a11y/useSemanticElements: a scroll container with a label is a region landmark, and <section> would add one for every wrapper
          <div className="table-wrap" tabIndex={0} role="region" aria-label="Channel events received">
            <table className="table" data-testid="events">
              <caption className="sr-only">Channel events received, newest first</caption>
              <thead>
                <tr>
                  <th scope="col">Received</th>
                  <th scope="col">Event</th>
                  <th scope="col">Market</th>
                  <th scope="col">Status</th>
                  <th scope="col">Reason code</th>
                </tr>
              </thead>
              <tbody>
                {data.events.map((entry) => (
                  <tr key={entry.webhookId} data-testid="event-row">
                    <td>{dateTime(entry.receivedAt)}</td>
                    <td>
                      <span title={EVENT_INFO[entry.event.event]?.meaning}>{EVENT_INFO[entry.event.event]?.label ?? entry.event.event}</span> <span className="muted">{entry.event.event}</span>
                    </td>
                    <td>
                      {entry.event.country} {entry.event.numberType} <span className="muted">{short(entry.event.accountId)}</span>
                    </td>
                    <td>{entry.event.status ? <Pill text={entry.event.status} /> : ''}</td>
                    <td>{entry.event.reasonCode ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
