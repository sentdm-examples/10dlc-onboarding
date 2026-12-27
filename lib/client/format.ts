import type { Stage } from '@/src/lifecycle';

export type Tone = '' | 'good' | 'warn' | 'bad' | 'info';

// The tone of a pill for a market or campaign status. Colour is never the only signal: every pill carries its status as words.
export const STATUS_TONE: Record<string, Tone> = {
  ACTIVE: 'good',
  PENDING_REVIEW: 'info',
  PROVISIONING: 'info',
  ACTION_NEEDED: 'warn',
  DECLINED: 'bad',
  INACTIVE: 'bad',
};

export const STAGE_TONE: Record<Stage, Tone> = {
  not_started: '',
  setting_up: 'info',
  needs_information: 'warn',
  needs_correction: 'warn',
  rejected: 'bad',
  suspended: 'bad',
  setup_failed: 'bad',
  in_review: 'info',
  acquiring_number: 'info',
  live: 'good',
  lapsed: 'bad',
};

export const WAITING_ON: Record<string, string> = { you: 'Waiting on you', sent: 'Waiting on Sent', registry: 'With the registry and carriers', nobody: 'Nothing to do' };

export const statusLabel = (status: string | null): string => (status ? status.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()) : 'Not held');

export function clock(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function dateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${clock(iso)}`;
}
