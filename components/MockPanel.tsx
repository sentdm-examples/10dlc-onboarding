'use client';

import { useEffect, useState } from 'react';
import { api, messageOf } from '@/lib/client/api';
import { useSession } from '@/lib/client/session';

interface Owner {
  id: string;
  name: string;
}

const SCENARIOS = [
  { value: 'approved', label: 'Approved' },
  { value: 'action-needed', label: 'Action needed, then approved' },
  { value: 'declined', label: 'Declined' },
];

// Test controls for the offline mock of Sent: choose the script the next registration follows, move a review one step, start over. Shown only against the mock, and
// never in the presentation view.
export function MockPanel({ onChange, ownerId }: { onChange: () => void; ownerId?: string | null }) {
  const { session, present } = useSession();
  const [owners, setOwners] = useState<Owner[]>([]);
  const [target, setTarget] = useState<string>(ownerId ?? '');
  const [scenario, setScenario] = useState('approved');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const active = Boolean(session?.mockControls) && !present;

  useEffect(() => {
    if (ownerId !== undefined && ownerId !== null) setTarget(ownerId);
  }, [ownerId]);

  useEffect(() => {
    if (!active) return;
    api<{ profiles: { id: string; name: string }[] }>('/api/profiles')
      .then((answer) => setOwners(answer.profiles))
      .catch(() => undefined);
  }, [active]);

  if (!active) return null;

  async function run(path: string, body: Record<string, unknown>) {
    setBusy(true);
    try {
      const answer = await api<{ note?: string; ok?: boolean; scenario?: string }>(path, { method: 'POST', body });
      setNote(answer.note ?? (answer.scenario ? `The next registration follows the ${answer.scenario} script.` : 'Done.'));
      onChange();
    } catch (error) {
      setNote(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="card mock-panel" data-testid="mock-panel">
      <summary>Review simulator for the mock of Sent</summary>
      <div className="grid-3">
        <label className="field">
          <span>Business</span>
          <select value={target} onChange={(event) => setTarget(event.target.value)}>
            <option value="">Your organization</option>
            {owners.map((owner) => (
              <option key={owner.id} value={owner.id}>
                {owner.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Script for its next registration</span>
          <select value={scenario} onChange={(event) => setScenario(event.target.value)}>
            {SCENARIOS.map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={() => run('/api/mock/scenario', { profileId: target || undefined, scenario })}>
          Use this script
        </button>
        <button type="button" className="btn primary" disabled={busy} onClick={() => run('/api/mock/advance', { profileId: target || undefined })}>
          Move the review one step
        </button>
        <button type="button" className="btn ghost" disabled={busy} onClick={() => run('/api/mock/reset', {})}>
          Start the mock over
        </button>
      </div>
      <p className="muted" role="status">
        {note}
      </p>
    </details>
  );
}
