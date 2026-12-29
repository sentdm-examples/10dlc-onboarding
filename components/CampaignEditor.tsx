'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Field } from '@/components/Field';
import { MockPanel } from '@/components/MockPanel';
import { Pill, StagePill, StatusPill } from '@/components/Pill';
import { ApiError, api, messageOf } from '@/lib/client/api';
import { STATUS_TONE } from '@/lib/client/format';
import { useDebounced, useLoad } from '@/lib/client/hooks';
import { useHref, useSession } from '@/lib/client/session';
import type { BoardRow } from '@/src/board';
import { explainCampaign } from '@/src/explain';
import { campaignEditability } from '@/src/lifecycle';
import type { PreviewRequest } from '@/src/requests';
import type { Campaign, UseCaseEntry } from '@/src/types';
import { campaignTier, type Issue, MAX_SAMPLES, MAX_USE_CASES } from '@/src/validate';
import { CAMPAIGN_FIELDS, USE_CASE_HELP } from '@/src/wizard';

interface MarketAnswer {
  row: BoardRow;
  campaigns: Campaign[];
  brand: { business_name: string | null } | null;
}

interface Plan {
  changes: Record<string, unknown>;
  issues: Issue[];
  request: PreviewRequest;
  curl: string;
}

type Edited = Record<string, unknown> & { use_cases?: UseCaseEntry[] };

const TEXT_KEYS = CAMPAIGN_FIELDS.map((ui) => ui.key);

const toEdited = (campaign: Campaign): Edited => {
  const out: Edited = { use_cases: (campaign.use_cases ?? []).map((entry) => ({ use_case: entry.use_case, sample_messages: [...entry.sample_messages] })) };
  for (const key of TEXT_KEYS) out[key] = String((campaign as Record<string, unknown>)[key] ?? '');
  return out;
};

export function CampaignEditor() {
  const { session } = useSession();
  const href = useHref();
  const [profileId, setProfileId] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [edited, setEdited] = useState<Edited>({});
  const [plan, setPlan] = useState<Plan | null>(null);
  const [planError, setPlanError] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ row: BoardRow; changes: string[]; sandbox: boolean } | null>(null);
  const [failure, setFailure] = useState<{ message: string; steps: string[]; issues: Issue[] } | null>(null);
  const [copied, setCopied] = useState('');
  const [key, setKey] = useState('');
  const loadedFor = useRef('');
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    // Only ids of the shape Sent uses are taken from the address, so nothing else from the address reaches a link or a request.
    const id = (name: string): string => (/^[0-9a-f-]{36}$/i.test(query.get(name) ?? '') ? (query.get(name) as string) : '');
    setProfileId(id('profile'));
    setCampaignId(id('campaign'));
    setKey(`fix-${crypto.randomUUID()}`);
  }, []);

  const profiles = useLoad(() => api<{ profiles: { id: string; name: string; hasMarket: boolean }[] }>('/api/profiles').catch(() => ({ profiles: [] })), 0);
  const market = useLoad(() => api<MarketAnswer>(`/api/market${profileId ? `?profile=${profileId}` : ''}`), 0, [profileId, saved?.row.status ?? '']);
  const campaigns = market.data?.campaigns ?? [];
  const selected = campaigns.find((campaign) => campaign.id === campaignId) ?? null;

  // Fill the form from the campaign once per campaign, so a re-read after a save does not overwrite what a person is typing.
  useEffect(() => {
    if (!selected?.id) return;
    const marker = `${profileId}:${selected.id}:${saved ? 'saved' : 'open'}`;
    if (loadedFor.current === marker) return;
    loadedFor.current = marker;
    setEdited(toEdited(selected));
    setPlan(null);
  }, [selected, profileId, saved]);

  const debounced = useDebounced(edited, 400);
  useEffect(() => {
    if (!selected?.id || Object.keys(debounced).length === 0) return;
    let live = true;
    api<Plan>('/api/campaigns/plan', { method: 'POST', body: { profileId: profileId || undefined, campaignId: selected.id, edited: debounced } })
      .then((answer) => {
        if (live) {
          setPlan(answer);
          setPlanError('');
        }
      })
      .catch((error: unknown) => live && setPlanError(messageOf(error)));
    return () => {
      live = false;
    };
  }, [debounced, selected?.id, profileId]);

  const issues = plan?.issues ?? [];
  const errors = issues.filter((issue) => issue.severity === 'error');
  const changed = Object.keys(plan?.changes ?? {});
  const at = (path: string) => issues.filter((issue) => issue.path === path);
  const tier = campaignTier(edited as never);

  const set = (field: string, value: string) => setEdited((now) => ({ ...now, [field]: value }));
  const textOf = (field: string): string => String(edited[field] ?? '');
  const setCases = (change: (cases: UseCaseEntry[]) => UseCaseEntry[]) => setEdited((now) => ({ ...now, use_cases: change(now.use_cases ?? []) }));
  const totalSamples = (edited.use_cases ?? []).reduce((sum, entry) => sum + entry.sample_messages.length, 0);

  async function save() {
    if (!selected?.id) return;
    setSaving(true);
    setFailure(null);
    try {
      const answer = await api<{ row: BoardRow; changes: Record<string, unknown>; sandbox?: boolean }>(`/api/campaigns/${selected.id}`, { method: 'PATCH', body: { profileId: profileId || undefined, edited, idempotencyKey: key } });
      setSaved({ row: answer.row, changes: Object.keys(answer.changes), sandbox: answer.sandbox === true });
      setKey(`fix-${crypto.randomUUID()}`);
      requestAnimationFrame(() => title.current?.focus());
      market.reload();
    } catch (error) {
      if (error instanceof ApiError) setFailure({ message: error.message, steps: error.steps, issues: error.issues });
      else setFailure({ message: messageOf(error), steps: [], issues: [] });
    } finally {
      setSaving(false);
    }
  }

  async function copy() {
    if (!plan) return;
    try {
      await navigator.clipboard.writeText(plan.curl);
      setCopied('Copied. It carries sandbox true, so Sent validates it and changes nothing.');
    } catch {
      setCopied('Your browser blocked the copy. Select the text above and copy it.');
    }
  }

  const useCaseOptions = useMemo(() => Object.keys(USE_CASE_HELP), []);
  const row = market.data?.row;

  return (
    <div className="band pad stack">
      <div className="head">
        <div>
          <p className="eyebrow">Campaigns</p>
          <h1>Correct a campaign</h1>
          <p className="lede">When a reviewer sends a campaign back, change only what they asked for. A correction sends the campaign back for review, and a campaign that Sent has filed changes only when Sent asks.</p>
        </div>
      </div>

      <div className="card owner-card">
        <label className="field">
          <span className="label">Business</span>
          <select
            value={profileId}
            onChange={(event) => {
              setProfileId(event.target.value);
              setCampaignId('');
              setSaved(null);
            }}
            data-testid="owner"
          >
            <option value="">Your organization</option>
            {(profiles.data?.profiles ?? []).map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <MockPanel onChange={market.reload} ownerId={profileId} />

      {market.error && (
        <p role="alert" className="notice bad" data-testid="market-error">
          {market.error}
        </p>
      )}

      {row && (
        <section className="card stack" aria-labelledby="market-title" data-testid="market">
          <div className="pills">
            <h2 id="market-title">{row.owner}, US 10DLC</h2>
            <StatusPill status={row.status} />
            <StagePill stage={row.stage.stage} label={row.stage.label} />
          </div>
          <p>
            <strong>{row.explanation.headline}.</strong> {row.explanation.meaning}
          </p>
          {row.reason && (
            <p className="quote" data-testid="reason">
              <span className="muted">Sent says{row.reasonCode ? ` (${row.reasonCode})` : ''}: </span>
              {row.reason}
            </p>
          )}
          <ol className="steps">
            {row.explanation.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </section>
      )}

      {market.data && campaigns.length === 0 && (
        <p className="notice info" data-testid="no-campaigns">
          This business has no campaign yet. <a href={href(`/onboard${profileId ? `?profile=${encodeURIComponent(profileId)}` : ''}`)}>Register one</a>.
        </p>
      )}

      {campaigns.length > 0 && (
        <section aria-labelledby="list-title" className="stack">
          <h2 id="list-title">Campaigns of this market</h2>
          <ul className="plain rows">
            {campaigns.map((campaign) => {
              const edit = campaignEditability(campaign);
              const explained = explainCampaign(campaign);
              const isSelected = campaign.id === campaignId;
              return (
                <li key={campaign.id} className="row-card" data-testid="campaign" data-selected={isSelected ? 'true' : undefined}>
                  <header>
                    <div>
                      <h3>{campaign.description ?? 'Campaign'}</h3>
                      <p className="muted">
                        {(campaign.use_cases ?? []).map((entry) => entry.use_case).join(', ')}, {campaign.volume ?? '?'} a day{campaign.inherit ? ', the organization\u2019s' : ''}
                      </p>
                    </div>
                    <div className="pills">
                      <Pill text={campaign.status ?? 'No status'} tone={campaign.status ? (STATUS_TONE[campaign.status] ?? '') : ''} testId="campaign-status" />
                    </div>
                  </header>
                  <p className="headline">{explained.headline}</p>
                  <p className="muted">{edit.why}</p>
                  <div className="actions">
                    <button
                      type="button"
                      className="btn small"
                      disabled={edit.editable === 'no'}
                      aria-pressed={isSelected}
                      onClick={() => {
                        setCampaignId(campaign.id ?? '');
                        setSaved(null);
                        setFailure(null);
                        requestAnimationFrame(() => title.current?.focus());
                      }}
                    >
                      {edit.editable === 'no' ? 'Cannot be changed' : 'Edit this campaign'}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {saved && (
        <section className="card stack" role="status" data-testid="saved">
          <h2>{saved.sandbox ? 'Correction checked by Sent, nothing changed' : 'Correction sent'}</h2>
          <p>
            {saved.sandbox
              ? `Sent accepted these fields in sandbox mode: ${saved.changes.join(', ')}. The campaign in your account is unchanged and its review has not moved.`
              : `Changed: ${saved.changes.join(', ')}. The market is now ${saved.row.stage.label.toLowerCase()}: ${saved.row.explanation.headline}.`}
          </p>
        </section>
      )}

      {selected?.id && !saved && (
        <section className="card step stack" aria-labelledby="edit-title" data-testid="editor">
          <h2 id="edit-title" ref={title} tabIndex={-1}>
            Edit the campaign
          </h2>
          {campaignEditability(selected).editable === 'maybe' && <p className="notice info">{campaignEditability(selected).why}</p>}
          {CAMPAIGN_FIELDS.filter((ui) => ui.key === 'description' || ui.key === 'volume' || ui.key === 'message_flow').map((ui) => (
            <Field
              key={ui.key}
              ui={ui}
              idPrefix="e"
              value={textOf(ui.key)}
              issues={at(`campaign.${ui.key}`)}
              showErrors
              required
              onChange={(value) => set(ui.key, value)}
              extra={ui.key === 'volume' ? <p className="hint">{tier === 'standard' ? 'Standard volume.' : tier === 'low' ? 'Low volume.' : ''} The tier is locked once the campaign is filed.</p> : undefined}
            />
          ))}

          <fieldset className="field">
            <legend>Use cases and sample messages</legend>
            <p className="hint" data-testid="sample-count">
              {totalSamples} of {MAX_SAMPLES} samples used. Lists are replaced whole when you change them.
            </p>
            {(edited.use_cases ?? []).map((entry, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the entries have no id, and the list is edited in place
              <div key={`${entry.use_case}-${index}`} className="card sub stack">
                <label className="field">
                  <span className="label">Use case {index + 1}</span>
                  <select value={entry.use_case} onChange={(event) => setCases((cases) => cases.map((item, position) => (position === index ? { ...item, use_case: event.target.value } : item)))}>
                    {useCaseOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                </label>
                {entry.sample_messages.map((sample, place) => {
                  const path = `campaign.use_cases[${index}].sample_messages[${place}]`;
                  return (
                    // biome-ignore lint/suspicious/noArrayIndexKey: the samples have no id, and the list is edited in place
                    <div key={`${index}-${place}`} className="sample">
                      <Field
                        ui={{ key: `s-${index}-${place}`, label: `Sample message ${place + 1} of use case ${index + 1}`, hint: '', control: 'textarea' }}
                        idPrefix="e"
                        value={sample}
                        issues={at(path)}
                        showErrors
                        required
                        onChange={(value) => setCases((cases) => cases.map((item, position) => (position === index ? { ...item, sample_messages: item.sample_messages.map((text, spot) => (spot === place ? value : text)) } : item)))}
                      />
                      {entry.sample_messages.length > 1 && (
                        <button type="button" className="btn ghost small" onClick={() => setCases((cases) => cases.map((item, position) => (position === index ? { ...item, sample_messages: item.sample_messages.filter((_, spot) => spot !== place) } : item)))}>
                          Remove sample {place + 1} of use case {index + 1}
                        </button>
                      )}
                    </div>
                  );
                })}
                <div className="actions">
                  <button type="button" className="btn small" disabled={totalSamples >= MAX_SAMPLES} onClick={() => setCases((cases) => cases.map((item, position) => (position === index ? { ...item, sample_messages: [...item.sample_messages, ''] } : item)))}>
                    Add a sample to use case {index + 1}
                  </button>
                  {(edited.use_cases ?? []).length > 1 && (
                    <button type="button" className="btn ghost small" onClick={() => setCases((cases) => cases.filter((_, position) => position !== index))}>
                      Remove use case {index + 1}
                    </button>
                  )}
                </div>
              </div>
            ))}
            <button type="button" className="btn small" disabled={(edited.use_cases ?? []).length >= MAX_USE_CASES} onClick={() => setCases((cases) => [...cases, { use_case: 'CUSTOMER_CARE', sample_messages: [''] }])}>
              Add a use case
            </button>
            <ul className="findings">
              {issues
                .filter((issue) => issue.path === 'campaign.use_cases' || issue.path.endsWith('.sample_messages'))
                .map((issue) => (
                  <li key={`${issue.path}-${issue.code}`} className={issue.severity}>
                    {issue.message} {issue.fix}
                  </li>
                ))}
            </ul>
          </fieldset>

          <div className="grid-3">
            {CAMPAIGN_FIELDS.filter((ui) => ui.key.endsWith('_keywords')).map((ui) => (
              <Field key={ui.key} ui={ui} idPrefix="e" value={textOf(ui.key)} issues={at(`campaign.${ui.key}`)} showErrors required onChange={(value) => set(ui.key, value)} />
            ))}
          </div>
          {CAMPAIGN_FIELDS.filter((ui) => ui.key.endsWith('_message')).map((ui) => (
            <Field key={ui.key} ui={ui} idPrefix="e" value={textOf(ui.key)} issues={at(`campaign.${ui.key}`)} showErrors required onChange={(value) => set(ui.key, value)} />
          ))}
          <div className="grid-2">
            {CAMPAIGN_FIELDS.filter((ui) => ui.key.endsWith('_link')).map((ui) => (
              <Field key={ui.key} ui={ui} idPrefix="e" value={textOf(ui.key)} issues={at(`campaign.${ui.key}`)} showErrors required onChange={(value) => set(ui.key, value)} />
            ))}
          </div>

          <section aria-labelledby="send-title" className="stack">
            <h3 id="send-title">What will be sent</h3>
            {planError && (
              <p role="alert" className="notice bad">
                {planError}
              </p>
            )}
            {plan && changed.length === 0 && <p className="muted">Nothing changed yet. Only the fields you change are sent, and a field you leave out keeps its value.</p>}
            {plan && changed.length > 0 && (
              <p data-testid="changes">
                Only these fields are sent: <strong>{changed.join(', ')}</strong>.
              </p>
            )}
            {errors.length > 0 && (
              <ul className="findings" data-testid="plan-errors">
                {errors
                  .filter((issue) => !issue.path.startsWith('campaign.use_cases') || issue.path === 'campaign.use_cases')
                  .map((issue) => (
                    <li key={`${issue.path}-${issue.code}`} className="error">
                      <strong>{issue.message}</strong> {issue.fix}
                    </li>
                  ))}
              </ul>
            )}
            {plan && (
              <>
                {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a code block that scrolls sideways must be reachable by keyboard */}
                {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: the label names the block for a screen reader */}
                <pre className="code" tabIndex={0} aria-label="The request as a curl command" data-testid="curl">
                  {plan.curl}
                </pre>
                <div className="actions">
                  <button type="button" className="btn small" onClick={copy}>
                    Copy the request
                  </button>
                  <span className="muted" role="status">
                    {copied}
                  </span>
                </div>
              </>
            )}
            {session?.writes ? (
              <div className="actions">
                <button type="button" className="btn primary" onClick={save} disabled={saving || changed.length === 0 || errors.length > 0} data-testid="save">
                  {saving ? 'Sending' : session.sandboxWrites ? 'Validate the correction with Sent' : 'Send the correction'}
                </button>
              </div>
            ) : (
              <p data-testid="read-only-submit">This console only reads from your account, so it does not send the correction. Copy the request above. It carries sandbox true, which makes Sent validate it and change nothing.</p>
            )}
            {failure && (
              <div role="alert" className="notice bad" data-testid="failure">
                <p>
                  <strong>{failure.message}</strong>
                </p>
                <ul className="plain">
                  {[...failure.steps, ...failure.issues.filter((issue) => issue.severity === 'error').map((issue) => `${issue.message} ${issue.fix}`)].map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        </section>
      )}
    </div>
  );
}
