'use client';

import { useMemo, useState } from 'react';
import { StagePill, StatusPill, Pill } from '@/components/Pill';
import { MockPanel } from '@/components/MockPanel';
import { api } from '@/lib/client/api';
import { clock, STATUS_TONE, WAITING_ON } from '@/lib/client/format';
import { useLoad } from '@/lib/client/hooks';
import { useHref, useSession } from '@/lib/client/session';
import type { Board, BoardRow } from '@/src/board';

type Answer = ({ configured: true } & Board) | { configured: false };

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'you', label: 'Needs you' },
  { id: 'registry', label: 'In review' },
  { id: 'sent', label: 'Sent is working' },
  { id: 'nobody', label: 'Live' },
] as const;

type FilterId = (typeof FILTERS)[number]['id'];

const placeLabel = (row: BoardRow): string => `${row.country || 'No country'} ${row.numberType === 'TEN_DLC' ? '10DLC' : (row.numberType ?? 'market')}`.trim();

function RowCard({ row, href, canWrite }: { row: BoardRow; href: (path: string) => string; canWrite: boolean }) {
  const fixable = row.campaigns.find((campaign) => campaign.status === 'ACTION_NEEDED' && !campaign.inherit && campaign.id);
  const profileQuery = row.profileId ? `profile=${row.profileId}` : '';
  return (
    <article className="row-card" data-testid="board-row" data-owner={row.owner} data-stage={row.stage.stage} aria-label={`${row.owner}, ${placeLabel(row)}`}>
      <header>
        <div>
          <h3>{row.owner}</h3>
          <p className="muted">
            {row.shortName ? `${row.shortName}, ` : ''}
            {placeLabel(row)}
          </p>
        </div>
        <div className="pills">
          {row.status && <StatusPill status={row.status} />}
          <StagePill stage={row.stage.stage} label={row.stage.label} />
        </div>
      </header>
      <p className="headline">{row.explanation.headline}</p>
      <p className="muted who">{WAITING_ON[row.stage.waitingOn]}</p>
      <dl className="facts">
        {row.brand && (
          <>
            <div>
              <dt>Brand</dt>
              <dd>
                {row.brand.businessName ?? 'Not named yet'}
                {row.brand.inherit ? ' (the organization\u2019s)' : ''}
              </dd>
            </div>
            <div>
              <dt>Vetting</dt>
              <dd data-testid="vetting">
                {row.brand.vetting === undefined ? 'Not registered yet' : row.brand.vetting === null ? 'No record' : `${row.brand.vettingHeadline}${row.brand.vetting.status ? ` (${row.brand.vetting.status})` : ''}`}
              </dd>
            </div>
          </>
        )}
        <div>
          <dt>Campaigns</dt>
          <dd>
            {row.campaigns.length === 0 ? (
              'None yet'
            ) : (
              <ul className="plain inline">
                {row.campaigns.map((campaign, index) => (
                  <li key={campaign.id ?? index}>
                    <Pill text={`${campaign.status ?? 'No status'}`} tone={campaign.status ? (STATUS_TONE[campaign.status] ?? '') : ''} testId="campaign-status" />{' '}
                    <span className="muted">
                      {campaign.useCases.join(', ') || 'No use case'}
                      {campaign.tier ? `, ${campaign.tier} volume` : ''}
                      {campaign.inherit ? ', the organization\u2019s' : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </dd>
        </div>
        {row.numbers.total > 0 && (
          <div>
            <dt>Numbers</dt>
            <dd>
              {row.numbers.active} of {row.numbers.total} active
            </dd>
          </div>
        )}
      </dl>
      {row.error && <p className="notice bad">This market could not be read: {row.error}</p>}
      <details>
        <summary>What this means and what to do</summary>
        <p>{row.explanation.meaning}</p>
        <ol className="steps">
          {row.explanation.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        {row.reason && (
          <p className="quote">
            <span className="muted">Sent says{row.reasonCode ? ` (${row.reasonCode})` : ''}: </span>
            {row.reason}
          </p>
        )}
        <p className="muted">
          Source: <a href={row.explanation.source}>Sent docs</a>
        </p>
      </details>
      <div className="actions">
        {row.stage.stage === 'not_started' && (
          <a className="btn primary small" href={href(`/onboard${profileQuery ? `?${profileQuery}` : ''}`)}>
            Start the registration
          </a>
        )}
        {fixable?.id && (
          <a className="btn primary small" href={href(`/campaigns?${profileQuery ? `${profileQuery}&` : ''}campaign=${fixable.id}`)}>
            {canWrite ? 'Fix the campaign' : 'See what to fix'}
          </a>
        )}
        {row.campaigns.length > 0 && !fixable && (
          <a className="btn small" href={href(`/campaigns${profileQuery ? `?${profileQuery}` : ''}`)}>
            Open the campaigns
          </a>
        )}
      </div>
    </article>
  );
}

export function BoardView() {
  const { session } = useSession();
  const href = useHref();
  const board = useLoad(() => api<Answer>('/api/board'), 15_000);
  const [filter, setFilter] = useState<FilterId>('all');
  const data = board.data;

  const rows = data?.configured ? data.rows : [];
  const counts = useMemo(() => {
    const out: Record<FilterId, number> = { all: rows.length, you: 0, registry: 0, sent: 0, nobody: 0 };
    for (const row of rows) out[row.stage.waitingOn] += 1;
    return out;
  }, [rows]);
  const shown = filter === 'all' ? rows : rows.filter((row) => row.stage.waitingOn === filter);

  return (
    <div className="band pad stack">
      <div className="head">
        <div>
          <p className="eyebrow">Status board</p>
          <h1>Where each registration stands</h1>
          <p className="lede">One row for every market of your organization and of each sender profile. Status lives on the market, so a profile can be live in one country and in review in another.</p>
        </div>
        {session?.mode === 'live' && (
          <p className="notice info" data-testid="read-only">
            {session.sandboxWrites
              ? 'Sandbox: the wizard sends a registration with sandbox true. Sent validates it, answers, and files nothing in your account.'
              : 'Read only: this console never files or changes a registration in your account.'}
          </p>
        )}
      </div>

      <MockPanel onChange={board.reload} />

      {board.error && (
        <p role="alert" className="notice bad">
          {board.error}
        </p>
      )}
      {data && !data.configured && (
        <section className="card stack" data-testid="unconfigured">
          <h2>No account is connected</h2>
          <p>
            Set <code>SENT_DM_API_KEY</code> in <code>.env</code> to read your account. The board only reads, so nothing is filed. To look around first, run <code>npm run demo</code>, which fills the board with fictional businesses at every stage.
          </p>
          <a className="btn small" href={href('/checklist')}>
            Open the checklist
          </a>
        </section>
      )}

      {data?.configured && (
        <>
          <div className="toolbar">
            <fieldset className="chips">
              <legend className="sr-only">Filter by who is waiting</legend>
              {FILTERS.map((entry) => (
                <button key={entry.id} type="button" className="chip-button" aria-pressed={filter === entry.id} onClick={() => setFilter(entry.id)}>
                  {entry.label} <span className="count">{counts[entry.id]}</span>
                </button>
              ))}
            </fieldset>
            <div className="refresh">
              <span className="muted" data-testid="updated">
                {board.updatedAt ? `Updated ${clock(board.updatedAt)}, refreshes every 15 seconds.` : 'Loading.'}
              </span>
              <button type="button" className="btn small" onClick={board.reload} disabled={board.loading}>
                Refresh
              </button>
            </div>
          </div>
          {data.truncated && (
            <p className="notice info" role="status">
              Showing the first {data.profilesRead} of {data.profilesTotal ?? 'many'} sender profiles. Raise BOARD_MAX_PROFILES to read more.
            </p>
          )}
          <h2 className="sr-only">Markets</h2>
          <div className="rows" aria-live="off">
            {shown.length === 0 ? <p className="muted">Nothing in this group.</p> : shown.map((row) => <RowCard key={row.key} row={row} href={href} canWrite={Boolean(session?.writes)} />)}
          </div>
        </>
      )}
      {!data && board.loading && <p className="muted">Reading the markets.</p>}
    </div>
  );
}
