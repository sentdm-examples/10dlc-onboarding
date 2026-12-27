'use client';

import { useMemo, useState } from 'react';
import { FactsPanel } from '@/components/FactsPanel';
import { api } from '@/lib/client/api';
import { useLoad, useStored } from '@/lib/client/hooks';
import type { Checklist } from '@/src/checklist';
import type { Fact, LiveFacts } from '@/src/facts';

interface CatalogAnswer {
  country: string;
  source: 'account' | 'bundled';
  warning: string | null;
  types: { type: string; checklist: Checklist; live: LiveFacts }[];
  time: Fact[];
  cost: Fact[];
}

const QUICK = ['US', 'GB'];

export function ChecklistView() {
  const [country, setCountry] = useState('US');
  const [draft, setDraft] = useState('US');
  const [type, setType] = useState<string | null>(null);
  const catalog = useLoad(() => api<CatalogAnswer>(`/api/catalog?country=${country}`), 0, [country]);
  const data = catalog.data;
  const active = data?.types.find((entry) => entry.type === type) ?? data?.types.find((entry) => entry.type === 'TEN_DLC') ?? data?.types[0];
  const [done, setDone] = useStored<Record<string, boolean>>(`tendlc-checklist-${country}-${active?.type ?? 'none'}`, {});

  const counts = useMemo(() => {
    const items = active?.checklist.items ?? [];
    return { total: items.length, ticked: items.filter((item) => done[item.id]).length };
  }, [active, done]);

  return (
    <div className="band pad stack">
      <div className="head">
        <div>
          <p className="eyebrow">Checklist</p>
          <h1>What a market asks for before you register</h1>
          <p className="lede">Built from the compliance catalog of Sent for a country, so you never track each country&apos;s rules yourself. Tick what you have ready. Your ticks stay in this browser tab.</p>
        </div>
      </div>

      <form
        className="toolbar"
        onSubmit={(event) => {
          event.preventDefault();
          const next = draft.trim().toUpperCase();
          if (/^[A-Z]{2}$/.test(next)) {
            setCountry(next);
            setType(null);
          }
        }}
      >
        <label className="field inline">
          <span className="label">Country code</span>
          <input value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={2} pattern="[A-Za-z]{2}" aria-describedby="country-hint" data-testid="country" />
        </label>
        <button type="submit" className="btn small">
          Show the checklist
        </button>
        <fieldset className="chips">
          <legend className="sr-only">Quick choices</legend>
          {QUICK.map((code) => (
            <button
              key={code}
              type="button"
              className="chip-button"
              aria-pressed={country === code}
              onClick={() => {
                setCountry(code);
                setDraft(code);
                setType(null);
              }}
            >
              {code}
            </button>
          ))}
        </fieldset>
      </form>
      <p className="hint" id="country-hint">
        Two letters, such as US or GB.
      </p>

      {catalog.error && (
        <p role="alert" className="notice bad">
          {catalog.error}
        </p>
      )}
      {data?.warning && <p className="notice info">{data.warning}</p>}
      {data && (
        <p className="muted" data-testid="source">
          {data.source === 'account' ? 'Read from your Sent account.' : 'From the catalog bundled with this repository, which a real read of the same endpoint produced.'}
        </p>
      )}

      {data && data.types.length === 0 && <p className="notice info">The catalog lists no sender type for {data.country} on SMS.</p>}

      {data && data.types.length > 1 && (
        <fieldset className="chips">
          <legend className="sr-only">Sender type</legend>
          {data.types.map((entry) => (
            <button key={entry.type} type="button" className="chip-button" aria-pressed={active?.type === entry.type} onClick={() => setType(entry.type)}>
              {entry.type}
            </button>
          ))}
        </fieldset>
      )}

      {active && (
        <>
          <section className="card stack" aria-labelledby="progress-title">
            <h2 id="progress-title">
              {active.checklist.country} {active.type}
            </h2>
            <p data-testid="progress">
              {counts.ticked} of {counts.total} ready
            </p>
            <progress max={counts.total} value={counts.ticked} aria-labelledby="progress-title" />
            {active.checklist.groups.map((group) => (
              <fieldset key={group} className="group">
                <legend>{group}</legend>
                <ul className="plain checklist">
                  {active.checklist.items
                    .filter((item) => item.group === group)
                    .map((item) => (
                      <li key={item.id}>
                        <label className="check">
                          <input type="checkbox" checked={Boolean(done[item.id])} onChange={(event) => setDone((now) => ({ ...now, [item.id]: event.target.checked }))} />
                          <span>
                            <strong>{item.title}</strong>
                            {item.required ? <span className="req"> required</span> : <span className="muted"> optional</span>}
                            <span className="detail">{item.detail}</span>
                            <span className="muted source">{item.source === 'catalog' ? 'From the compliance catalog' : `From the ${item.source}`}</span>
                          </span>
                        </label>
                      </li>
                    ))}
                </ul>
              </fieldset>
            ))}
          </section>
          {active.type === 'TEN_DLC' ? (
            <FactsPanel time={data?.time ?? []} cost={data?.cost ?? []} live={active.live} />
          ) : (
            <section className="card" aria-labelledby="live-title" data-testid="facts-panel">
              <h2 id="live-title">What the catalog says about time and cost</h2>
              {[active.live.eta, ...active.live.fees, ...active.live.terms].filter(Boolean).length === 0 ? (
                <p className="muted">The catalog lists no time to go live and no fee for this sender type.</p>
              ) : (
                <ul className="plain">
                  {[active.live.eta, ...active.live.fees, ...active.live.terms].filter(Boolean).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
      {!data && catalog.loading && <p className="muted">Reading the catalog.</p>}
    </div>
  );
}
