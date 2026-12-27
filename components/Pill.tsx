import { STAGE_TONE, STATUS_TONE, statusLabel, type Tone } from '@/lib/client/format';
import type { Stage } from '@/src/lifecycle';

export function Pill({ text, tone = '', testId }: { text: string; tone?: Tone; testId?: string }) {
  return (
    <span className={`pill ${tone}`.trim()} data-testid={testId}>
      {text}
    </span>
  );
}

export function StatusPill({ status, testId = 'status' }: { status: string | null; testId?: string }) {
  return <Pill text={statusLabel(status)} tone={status ? (STATUS_TONE[status] ?? '') : ''} testId={testId} />;
}

export function StagePill({ stage, label }: { stage: Stage; label: string }) {
  return <Pill text={label} tone={STAGE_TONE[stage]} testId="stage" />;
}
