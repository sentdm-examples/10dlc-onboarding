'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FactsPanel } from '@/components/FactsPanel';
import { Field } from '@/components/Field';
import { MockPanel } from '@/components/MockPanel';
import { StagePill, StatusPill } from '@/components/Pill';
import { ApiError, api, messageOf } from '@/lib/client/api';
import { useLoad, useStored } from '@/lib/client/hooks';
import { useHref, useSession } from '@/lib/client/session';
import type { BoardRow } from '@/src/board';
import { fieldByKey } from '@/src/catalog';
import type { Fact, LiveFacts } from '@/src/facts';
import { buildOpenMarketBody, curlOf, normalizeBrand, normalizeCampaign, previewRequest } from '@/src/requests';
import type { FieldSpec } from '@/src/types';
import { campaignTier, DEFAULT_SPEC, hasErrors, type Issue, MAX_SAMPLES, MAX_USE_CASES, validateBrand, validateCampaign } from '@/src/validate';
import { BRAND_FIELDS, CAMPAIGN_FIELDS, type Draft, emptyDraft, issuesByStep, sampleDraft, STEPS, type StepId, stepOf, USE_CASE_HELP } from '@/src/wizard';

interface CatalogAnswer {
  spec: { brand: FieldSpec[]; campaign: FieldSpec[] } | null;
  useCases: { value: string; help: string }[];
  time: Fact[];
  cost: Fact[];
  types: { type: string; live: LiveFacts }[];
  source: string;
  warning: string | null;
}

interface MarketAnswer {
  row: BoardRow;
  brand: { business_name: string | null; inherit: boolean | null } | null;
}

interface Saved {
  draft: Draft;
  step: StepId;
  reached: number;
  profileId: string;
  scenario: string;
  key: string;
}

interface Result {
  row: BoardRow;
  warnings: Issue[];
  // Set when Sent validated the request in sandbox mode and filed nothing. `sent` is what it answered.
  sandbox?: boolean;
  sent?: { status: string | null; reasonCode: string | null; reason: string | null; brandName: string | null; useCases: string[]; volume: string | null };
}

const newKey = (): string => `register-${crypto.randomUUID()}`;
const initial = (): Saved => ({ draft: emptyDraft(), step: 'identity', reached: 0, profileId: '', scenario: 'approved', key: '' });

const maskTaxId = (value: string): string => (value.length > 4 ? `${'\u2022'.repeat(value.length - 4)}${value.slice(-4)}` : value);

type FieldList = readonly (typeof BRAND_FIELDS)[number][];

export function Wizard() {
  const { session, present } = useSession();
  const href = useHref();
  const [saved, setSaved, ready] = useStored<Saved>('tendlc-onboarding-draft-v1', initial());
  const [attempted, setAttempted] = useState<Set<string>>(new Set());
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<{ message: string; steps: string[]; issues: Issue[] } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [copied, setCopied] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);

  const catalog = useLoad(() => api<CatalogAnswer>('/api/catalog?country=US'), 0);
  const profiles = useLoad(() => api<{ profiles: { id: string; name: string; hasMarket: boolean }[] }>('/api/profiles').catch(() => ({ profiles: [] })), 0);
  const market = useLoad(() => api<MarketAnswer>(`/api/market${saved.profileId ? `?profile=${saved.profileId}` : ''}`).catch(() => null), 0, [saved.profileId, result?.row.status ?? '']);

  // ?profile= picks who to register for and ?sample=1 fills the draft with a fictional business. Both are read once, after the stored draft.
  const applied = useRef(false);
  useEffect(() => {
    if (!ready || applied.current) return;
    applied.current = true;
    const query = new URLSearchParams(window.location.search);
    const requested = query.get('profile') ?? '';
    const profile = /^[0-9a-f-]{36}$/i.test(requested) ? requested : null;
    const sample = query.get('sample') === '1';
    setSaved((now) => ({ ...now, key: now.key || newKey(), profileId: profile ?? now.profileId, ...(sample ? { draft: sampleDraft(), step: 'identity' as StepId, reached: STEPS.length - 1 } : {}) }));
  }, [ready, setSaved]);

  const spec = catalog.data?.spec ?? DEFAULT_SPEC;
  // The answer on screen may be for the owner chosen before, or for the organization while the first business to register for is being picked. The wizard decides between
  // the full steps and the campaign only steps from an answer that belongs to the chosen owner, and only once that choice is made, so the steps never flash and flip.
  const [defaulted, setDefaulted] = useState(false);
  const marketNow = market.data && (market.data.row.profileId ?? '') === saved.profileId ? market.data : null;
  const campaignOnly = defaulted && Boolean(marketNow && marketNow.row.stage.stage !== 'not_started' && marketNow.brand);
  const steps = useMemo(() => (campaignOnly ? STEPS.filter((step) => step.id !== 'identity' && step.id !== 'brand') : STEPS), [campaignOnly]);
  const stepIndex = Math.max(0, steps.findIndex((step) => step.id === saved.step));
  const current = steps[stepIndex] ?? steps[0] ?? (STEPS[0] as (typeof STEPS)[number]);
  const brandName = campaignOnly ? (marketNow?.brand?.business_name ?? '') : (saved.draft.brand.business_name?.trim() ?? '');

  const brandResult = useMemo(() => validateBrand(saved.draft.brand, spec), [saved.draft.brand, spec]);
  const campaignResult = useMemo(() => validateCampaign(saved.draft.campaign, spec, { brandName }), [saved.draft.campaign, spec, brandName]);
  const issues = useMemo(() => [...(campaignOnly ? [] : brandResult.issues), ...campaignResult.issues], [campaignOnly, brandResult, campaignResult]);
  const byStep = useMemo(() => issuesByStep(issues), [issues]);
  const tier = campaignTier(saved.draft.campaign);
  const blocked = hasErrors(issues);

  const go = useCallback(
    (id: StepId) => {
      setSaved((now) => ({ ...now, step: id, reached: Math.max(now.reached, steps.findIndex((step) => step.id === id)) }));
      // The heading takes focus after a step change, so a screen reader starts at the step. If the person has put the cursor into a field since the click, by the time the
      // frame comes, the field keeps it: taking it away would drop what they type next.
      const before = document.activeElement;
      requestAnimationFrame(() => {
        const now = document.activeElement;
        const moved = now !== before && now instanceof HTMLElement && now.matches('input, textarea, select');
        if (!moved) heading.current?.focus();
      });
    },
    [setSaved, steps],
  );

  const setBrand = (key: string, value: string) => setSaved((now) => ({ ...now, draft: { ...now.draft, brand: { ...now.draft.brand, [key]: value } } }));
  const setCampaign = (key: string, value: string) => setSaved((now) => ({ ...now, draft: { ...now.draft, campaign: { ...now.draft.campaign, [key]: value } } }));
  const setUseCases = (change: (cases: NonNullable<Draft['campaign']['use_cases']>) => NonNullable<Draft['campaign']['use_cases']>) =>
    setSaved((now) => ({ ...now, draft: { ...now.draft, campaign: { ...now.draft.campaign, use_cases: change(now.draft.campaign.use_cases ?? []) } } }));
  const touch = (path: string) => setTouched((now) => new Set(now).add(path));
  const shows = (path: string) => attempted.has(current.id) || touched.has(path);
  const at = (path: string) => issues.filter((issue) => issue.path === path);

  function next() {
    setAttempted((now) => new Set(now).add(current.id));
    if ((byStep[current.id] ?? []).some((issue) => issue.severity === 'error')) {
      requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    const target = steps[stepIndex + 1];
    if (target) go(target.id);
  }

  function back() {
    const target = steps[stepIndex - 1];
    if (target) go(target.id);
  }

  const curl = useMemo(() => {
    const profileId = saved.profileId || undefined;
    const idempotencyKey = saved.key || 'register-preview';
    const request = campaignOnly
      ? previewRequest({ method: 'POST', path: '/v3/channels/sms/US/TEN_DLC/campaigns', body: normalizeCampaign(saved.draft.campaign), profileId, idempotencyKey })
      : previewRequest({ method: 'POST', path: '/v3/channels/sms', body: buildOpenMarketBody({ brand: saved.draft.brand, campaign: saved.draft.campaign }) as unknown as Record<string, unknown>, profileId, idempotencyKey });
    return curlOf(request);
  }, [campaignOnly, saved.draft, saved.profileId, saved.key]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(curl);
      setCopied('Copied. It carries sandbox true, so Sent validates it and files nothing.');
    } catch {
      setCopied('Your browser blocked the copy. Select the text above and copy it.');
    }
  }

  async function submit() {
    setSubmitting(true);
    setFailure(null);
    try {
      const answer = await api<Result>('/api/register', {
        method: 'POST',
        body: { brand: campaignOnly ? undefined : normalizeBrand(saved.draft.brand), campaign: normalizeCampaign(saved.draft.campaign), profileId: saved.profileId || undefined, scenario: present ? undefined : saved.scenario, idempotencyKey: saved.key, campaignOnly },
      });
      setResult(answer);
    } catch (error) {
      if (error instanceof ApiError) setFailure({ message: error.message, steps: error.steps, issues: error.issues });
      else setFailure({ message: messageOf(error), steps: [], issues: [] });
    } finally {
      setSubmitting(false);
    }
  }

  function startAgain() {
    setResult(null);
    setFailure(null);
    setAttempted(new Set());
    setTouched(new Set());
    setSaved({ ...initial(), key: newKey(), profileId: saved.profileId });
  }

  // Without ?profile=, start on the organization when it has no market yet. When it already holds one, the first business that has not started is the useful default.
  useEffect(() => {
    if (!ready || defaulted || !profiles.data) return;
    if (saved.profileId !== '' || new URLSearchParams(window.location.search).has('profile')) {
      setDefaulted(true);
      return;
    }
    if (!marketNow && market.loading) return;
    setDefaulted(true);
    if (!marketNow || marketNow.row.stage.stage === 'not_started') return;
    const open = profiles.data.profiles.find((profile) => !profile.hasMarket);
    if (open) setSaved((now) => ({ ...now, profileId: open.id }));
  }, [ready, defaulted, marketNow, market.loading, profiles.data, saved.profileId, setSaved]);

  // The heading of the result takes focus once it is on the page. Waiting a frame was not enough in Safari, which ran it before React had drawn the heading.
  useEffect(() => {
    if (result) heading.current?.focus();
  }, [result]);

  const owner = profiles.data?.profiles.find((profile) => profile.id === saved.profileId);
  const typeLive = catalog.data?.types.find((entry) => entry.type === 'TEN_DLC')?.live;
  const chosen = new Set((saved.draft.campaign.use_cases ?? []).map((entry) => entry.use_case));
  const totalSamples = (saved.draft.campaign.use_cases ?? []).reduce((sum, entry) => sum + entry.sample_messages.length, 0);

  const renderFields = (scope: 'brand' | 'campaign', list: FieldList, specList: FieldSpec[]) =>
    list.map((ui) => {
      const field = fieldByKey(specList, ui.key);
      const path = `${scope}.${ui.key}`;
      const value = scope === 'brand' ? (saved.draft.brand[ui.key] ?? '') : String((saved.draft.campaign as Record<string, unknown>)[ui.key] ?? '');
      const extra =
        ui.key === 'volume' ? (
          <p className="hint" data-testid="tier">
            {tier === 'standard' ? 'Standard volume: 2,000 or more messages a day.' : tier === 'low' ? 'Low volume: below 2,000 messages a day.' : 'The tier follows from this number.'}
          </p>
        ) : undefined;
      return (
        <Field
          key={path}
          ui={ui}
          idPrefix="w"
          value={value}
          required={field?.required}
          options={field?.options}
          issues={at(path)}
          showErrors={shows(path)}
          onChange={(next2) => (scope === 'brand' ? setBrand(ui.key, next2) : setCampaign(ui.key, next2))}
          onBlur={() => touch(path)}
          extra={extra}
        />
      );
    });

  if (result) {
    return (
      <div className="band pad stack" data-testid="result">
        {result.sandbox && result.sent ? (
          <>
            <p className="eyebrow">Checked by Sent, nothing filed</p>
            <h1 ref={heading} tabIndex={-1}>
              Sent accepted this registration in sandbox mode
            </h1>
            <p>Sent checked the request against its own rules and answered as if it had accepted it. Nothing was filed with The Campaign Registry and nothing changed in your account.</p>
            <section className="card stack" aria-labelledby="sandbox-answer-title" data-testid="sandbox-answer">
              <h2 id="sandbox-answer-title">What Sent answered</h2>
              <dl className="facts">
                <div>
                  <dt>Status</dt>
                  <dd>
                    {result.sent.status ?? 'none'}
                    {result.sent.reasonCode ? ` (${result.sent.reasonCode})` : ''}
                  </dd>
                </div>
                {result.sent.reason && (
                  <div>
                    <dt>Sent says</dt>
                    <dd>{result.sent.reason}</dd>
                  </div>
                )}
                {result.sent.brandName && (
                  <div>
                    <dt>Brand</dt>
                    <dd>{result.sent.brandName}</dd>
                  </div>
                )}
                {result.sent.useCases.length > 0 && (
                  <div>
                    <dt>Use cases</dt>
                    <dd>{result.sent.useCases.join(', ')}</dd>
                  </div>
                )}
                {result.sent.volume && (
                  <div>
                    <dt>Messages per day</dt>
                    <dd>{result.sent.volume}</dd>
                  </div>
                )}
              </dl>
              <p className="muted">The answer is made up for this request, so its status and identifiers refer to nothing stored. To file it for real, send the same request without sandbox true. A filed registration cannot be taken back.</p>
            </section>
          </>
        ) : (
          <>
            <p className="eyebrow">Registration filed</p>
            <h1 ref={heading} tabIndex={-1}>
              {result.row.owner}: {result.row.explanation.headline}
            </h1>
            <div className="pills">
              <StatusPill status={result.row.status} />
              <StagePill stage={result.row.stage.stage} label={result.row.stage.label} />
            </div>
            <p>{result.row.explanation.meaning}</p>
            <ol className="steps">
              {result.row.explanation.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </>
        )}
        {result.warnings.length > 0 && (
          <section aria-label="What reviewers look for">
            <h2>What reviewers look for</h2>
            <ul className="findings">
              {result.warnings.map((issue) => (
                <li key={`${issue.path}-${issue.code}`} className="warning">
                  {issue.message} {issue.fix}
                </li>
              ))}
            </ul>
          </section>
        )}
        <MockPanel onChange={market.reload} ownerId={saved.profileId} />
        <div className="actions">
          <a className="btn primary" href={href('/')}>
            See the status board
          </a>
          <button type="button" className="btn" onClick={startAgain}>
            Register another business
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="band pad stack">
      <div className="head">
        <div>
          <p className="eyebrow">Register</p>
          <h1>US 10DLC registration</h1>
          <p className="lede">
            {campaignOnly ? 'This business already holds a registered brand, so you are adding a campaign.' : 'Six short steps, checked against the compliance catalog as you go. Nothing is sent until the last step.'}
          </p>
        </div>
      </div>

      {catalog.data?.warning && <p className="notice info">{catalog.data.warning}</p>}

      <div className="card owner-card">
        <label className="field">
          <span className="label">Register for</span>
          <select value={saved.profileId} onChange={(event) => setSaved((now) => ({ ...now, profileId: event.target.value }))} data-testid="owner">
            <option value="">Your organization</option>
            {(profiles.data?.profiles ?? []).map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.name}
                {profile.hasMarket ? ' (holds a US 10DLC market)' : ''}
              </option>
            ))}
          </select>
        </label>
        {defaulted && marketNow && marketNow.row.stage.stage !== 'not_started' && (
          <p className="muted" data-testid="owner-state">
            {owner?.name ?? 'Your organization'} holds the US 10DLC market: {marketNow.row.stage.label.toLowerCase()}.{' '}
            {campaignOnly ? `The brand ${marketNow.brand?.business_name ?? ''} is already filed, so only the campaign steps follow.` : ''}
          </p>
        )}
      </div>

      <nav aria-label="Steps">
        <ol className="stepper">
          {steps.map((step, index) => (
            <li key={step.id}>
              <button type="button" className="step-button" aria-current={step.id === current.id ? 'step' : undefined} disabled={index > Math.max(saved.reached, stepIndex)} onClick={() => go(step.id)}>
                <span className="num" aria-hidden="true">
                  {index + 1}
                </span>
                <span>{step.title}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <section className="card step" aria-labelledby="step-title" data-testid={`step-${current.id}`}>
        <h2 id="step-title" ref={heading} tabIndex={-1}>
          {stepIndex + 1}. {current.title}
        </h2>
        <p className="muted">{current.intro}</p>

        {current.id === 'identity' && (
          <div className="grid-2">
            {renderFields(
              'brand',
              BRAND_FIELDS.filter((ui) => ui.step === 'identity'),
              spec.brand,
            )}
          </div>
        )}
        {current.id === 'brand' && (
          <div className="grid-2">
            {renderFields(
              'brand',
              BRAND_FIELDS.filter((ui) => ui.step === 'brand'),
              spec.brand,
            )}
          </div>
        )}

        {current.id === 'use-case' && (
          <>
            {renderFields(
              'campaign',
              CAMPAIGN_FIELDS.filter((ui) => ui.step === 'use-case'),
              spec.campaign,
            )}
            <fieldset className="field" data-testid="use-cases">
              <legend>
                Use cases <span className="req">required, 1 to {MAX_USE_CASES}</span>
              </legend>
              <p className="hint" id="uc-hint">
                Choose what you really send. Sent adds MIXED or LOW_VOLUME itself from your volume and use cases, so they are not in the list.
              </p>
              <div className="checks" aria-describedby="uc-hint">
                {(catalog.data?.useCases ?? Object.entries(USE_CASE_HELP).map(([value, help]) => ({ value, help }))).map((entry) => (
                  <label key={entry.value} className="check">
                    <input
                      type="checkbox"
                      checked={chosen.has(entry.value)}
                      disabled={!chosen.has(entry.value) && chosen.size >= MAX_USE_CASES}
                      onChange={(event) => setUseCases((cases) => (event.target.checked ? [...cases.filter((item) => item.use_case !== ''), { use_case: entry.value, sample_messages: [''] }] : cases.filter((item) => item.use_case !== entry.value)))}
                    />
                    <span>
                      <strong>{entry.value}</strong>
                      <span className="muted"> {entry.help}</span>
                    </span>
                  </label>
                ))}
              </div>
              <FindingList
                issues={issues.filter((issue) => (issue.path === 'campaign.use_cases' || /^campaign\.use_cases\[\d+\]\.use_case$/.test(issue.path)) && !['standard_samples', 'too_many_samples'].includes(issue.code))}
                show={attempted.has('use-case')}
              />
            </fieldset>
          </>
        )}

        {current.id === 'samples' && (
          <>
            <p className="hint" data-testid="sample-count">
              {totalSamples} of {MAX_SAMPLES} sample messages used.
            </p>
            {(saved.draft.campaign.use_cases ?? []).filter((entry) => entry.use_case !== '').length === 0 && <p className="notice info">Choose a use case in the previous step first.</p>}
            {(saved.draft.campaign.use_cases ?? []).map((entry, index) =>
              entry.use_case === '' ? null : (
                <fieldset key={entry.use_case} className="field samples">
                  <legend>{entry.use_case}</legend>
                  <p className="hint">{USE_CASE_HELP[entry.use_case] ?? ''}</p>
                  {entry.sample_messages.map((sample, place) => {
                    const path = `campaign.use_cases[${index}].sample_messages[${place}]`;
                    return (
                      // biome-ignore lint/suspicious/noArrayIndexKey: the samples have no id, and the list is edited in place
                      <div key={`${entry.use_case}-${place}`} className="sample">
                        <Field
                          ui={{ key: `${entry.use_case}-s${place}`, label: `Sample message ${place + 1}`, hint: '', control: 'textarea' }}
                          idPrefix="s"
                          value={sample}
                          issues={at(path)}
                          showErrors={shows(path)}
                          required
                          onBlur={() => touch(path)}
                          onChange={(value) => setUseCases((cases) => cases.map((item, position) => (position === index ? { ...item, sample_messages: item.sample_messages.map((text, spot) => (spot === place ? value : text)) } : item)))}
                        />
                        {entry.sample_messages.length > 1 && (
                          <button type="button" className="btn ghost small" onClick={() => setUseCases((cases) => cases.map((item, position) => (position === index ? { ...item, sample_messages: item.sample_messages.filter((_, spot) => spot !== place) } : item)))}>
                            Remove sample {place + 1} of {entry.use_case}
                          </button>
                        )}
                      </div>
                    );
                  })}
                  <FindingList issues={at(`campaign.use_cases[${index}].sample_messages`)} show={attempted.has('samples')} />
                  <button type="button" className="btn small" disabled={totalSamples >= MAX_SAMPLES} onClick={() => setUseCases((cases) => cases.map((item, position) => (position === index ? { ...item, sample_messages: [...item.sample_messages, ''] } : item)))}>
                    Add a sample for {entry.use_case}
                  </button>
                </fieldset>
              ),
            )}
            <FindingList issues={issues.filter((issue) => ['standard_samples', 'too_many_samples'].includes(issue.code))} show={attempted.has('samples')} />
          </>
        )}

        {current.id === 'consent' && (
          <>
            {renderFields(
              'campaign',
              CAMPAIGN_FIELDS.filter((ui) => ui.key === 'message_flow'),
              spec.campaign,
            )}
            <div className="grid-3">
              {renderFields(
                'campaign',
                CAMPAIGN_FIELDS.filter((ui) => ui.key.endsWith('_keywords')),
                spec.campaign,
              )}
            </div>
            {renderFields(
              'campaign',
              CAMPAIGN_FIELDS.filter((ui) => ui.key.endsWith('_message')),
              spec.campaign,
            )}
            <div className="grid-2">
              {renderFields(
                'campaign',
                CAMPAIGN_FIELDS.filter((ui) => ui.key.endsWith('_link')),
                spec.campaign,
              )}
            </div>
          </>
        )}

        {current.id === 'review' && (
          <Review draft={saved.draft} campaignOnly={campaignOnly} brandName={brandName} issues={issues} tier={tier} go={go} curl={curl} copy={copy} copied={copied} facts={catalog.data ? { time: catalog.data.time, cost: catalog.data.cost, live: typeLive } : null} />
        )}

        <div className="actions step-actions">
          <button type="button" className="btn" onClick={back} disabled={stepIndex === 0}>
            Back
          </button>
          {current.id !== 'review' && (
            <button type="button" className="btn primary" onClick={next}>
              Next
            </button>
          )}
          {!present && current.id !== 'review' && (
            <button type="button" className="btn ghost" onClick={() => setSaved((now) => ({ ...now, draft: sampleDraft(), reached: steps.length - 1 }))} data-testid="fill-sample">
              Fill with sample data
            </button>
          )}
        </div>
      </section>

      {current.id === 'review' && (
        <section className="card stack" aria-labelledby="submit-title">
          <h2 id="submit-title">Send it</h2>
          {blocked && <p className="notice bad">Fix the errors above first. Sent would refuse this request.</p>}
          {session?.writes ? (
            <>
              {!present && session.mockControls && (
                <label className="field narrow">
                  <span className="label">Script the mock of Sent follows</span>
                  <select value={saved.scenario} onChange={(event) => setSaved((now) => ({ ...now, scenario: event.target.value }))} data-testid="scenario">
                    <option value="approved">Approved</option>
                    <option value="action-needed">Action needed, then approved</option>
                    <option value="declined">Declined</option>
                  </select>
                </label>
              )}
              <div className="actions">
                <button type="button" className="btn primary" disabled={blocked || submitting} onClick={submit} data-testid="submit">
                  {submitting ? 'Sending' : session.sandboxWrites ? (campaignOnly ? 'Validate the campaign with Sent' : 'Validate the registration with Sent') : campaignOnly ? 'Add the campaign' : 'File the registration'}
                </button>
              </div>
            </>
          ) : (
            <p data-testid="read-only-submit">
              This console only reads from your account. A registration is filed with The Campaign Registry and cannot be taken back, so it is not sent from here. Copy the request above. It carries <code>sandbox: true</code>, which makes Sent validate it and apply nothing. Remove that line when you are ready to file.
            </p>
          )}
          {failure && (
            <div role="alert" className="notice bad" data-testid="failure">
              <p>
                <strong>{failure.message}</strong>
              </p>
              {failure.steps.length > 0 && (
                <ul className="plain">
                  {failure.steps.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ul>
              )}
              {failure.issues.length > 0 && <FindingList issues={failure.issues} show />}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function FindingList({ issues, show }: { issues: readonly Issue[]; show: boolean }) {
  const visible = issues.filter((issue) => issue.severity === 'warning' || show);
  if (visible.length === 0) return null;
  return (
    <ul className="findings">
      {visible.map((issue) => (
        <li key={`${issue.path}-${issue.code}-${issue.message}`} className={issue.severity}>
          {issue.severity === 'error' ? <strong>{issue.message}</strong> : issue.message} {issue.fix}
        </li>
      ))}
    </ul>
  );
}

function Review({
  draft,
  campaignOnly,
  brandName,
  issues,
  tier,
  go,
  curl,
  copy,
  copied,
  facts,
}: {
  draft: Draft;
  campaignOnly: boolean;
  brandName: string;
  issues: Issue[];
  tier: 'low' | 'standard' | null;
  go: (id: StepId) => void;
  curl: string;
  copy: () => void;
  copied: string;
  facts: { time: Fact[]; cost: Fact[]; live?: LiveFacts } | null;
}) {
  const errors = issues.filter((issue) => issue.severity === 'error');
  const warnings = issues.filter((issue) => issue.severity === 'warning');
  const campaign = draft.campaign;
  return (
    <div className="stack" data-testid="review">
      <section aria-labelledby="problems-title" className="stack">
        <h3 id="problems-title">What Sent would refuse</h3>
        {errors.length === 0 ? (
          <p className="notice good" data-testid="no-errors">
            Nothing. Every field passes the rules of the compliance catalog.
          </p>
        ) : (
          <ul className="findings" data-testid="errors">
            {errors.map((issue) => (
              <li key={`${issue.path}-${issue.code}`} className="error">
                <strong>{issue.message}</strong> {issue.fix}{' '}
                <button type="button" className="link" onClick={() => go(stepOf(issue))}>
                  Go to the step
                </button>
              </li>
            ))}
          </ul>
        )}
        <h3>What reviewers look for</h3>
        {warnings.length === 0 ? (
          <p className="notice good" data-testid="no-warnings">
            Nothing stands out. Each message has the elements the registration guide lists.
          </p>
        ) : (
          <ul className="findings" data-testid="warnings">
            {warnings.map((issue) => (
              <li key={`${issue.path}-${issue.code}`} className="warning">
                {issue.message} {issue.fix}{' '}
                <button type="button" className="link" onClick={() => go(stepOf(issue))}>
                  Go to the step
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="summary-title" className="grid-2">
        <div>
          <h3 id="summary-title">{campaignOnly ? 'Brand (already filed)' : 'Brand'}</h3>
          {campaignOnly ? (
            <p>{brandName || 'The brand of this market'}</p>
          ) : (
            <dl className="facts">
              {BRAND_FIELDS.map((ui) => (
                <div key={ui.key}>
                  <dt>{ui.label}</dt>
                  <dd>{ui.key === 'tax_id' ? maskTaxId(draft.brand[ui.key] ?? '') : (draft.brand[ui.key] ?? '')}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <div>
          <h3>Campaign</h3>
          <dl className="facts">
            <div>
              <dt>Description</dt>
              <dd>{campaign.description}</dd>
            </div>
            <div>
              <dt>Volume</dt>
              <dd>
                {String(campaign.volume ?? '')} a day{tier ? `, ${tier} volume` : ''}
              </dd>
            </div>
            <div>
              <dt>Use cases</dt>
              <dd>{(campaign.use_cases ?? []).map((entry) => `${entry.use_case} (${entry.sample_messages.filter((sample) => sample.trim() !== '').length})`).join(', ')}</dd>
            </div>
            <div>
              <dt>Keywords</dt>
              <dd>
                {campaign.opt_in_keywords} / {campaign.opt_out_keywords} / {campaign.help_keywords}
              </dd>
            </div>
          </dl>
        </div>
      </section>

      {facts && <FactsPanel time={facts.time} cost={facts.cost} live={facts.live} />}

      <section aria-labelledby="request-title" className="stack">
        <h3 id="request-title">The request</h3>
        <p className="muted">
          This is what is sent, with your key left out. Sent validates a body that has <code>sandbox: true</code> and applies nothing.
        </p>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a code block that scrolls sideways must be reachable by keyboard */}
        {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: the label names the block for a screen reader */}
        <pre className="code" data-testid="curl" tabIndex={0} aria-label="The request as a curl command">
          {curl}
        </pre>
        <div className="actions">
          <button type="button" className="btn small" onClick={copy}>
            Copy the request
          </button>
          <span className="muted" role="status">
            {copied}
          </span>
        </div>
      </section>
    </div>
  );
}
