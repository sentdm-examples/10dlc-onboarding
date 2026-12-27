import { diffMarket, type StatusChange } from './lifecycle';
import type { RegistrationApi } from './sent-client';
import type { SmsMarket } from './types';

// Follows one market by polling GET /v3/channels/sms/{country}/{type}: the same read the status board makes, repeated, with what changed between two reads. A channel webhook
// ("Events Reference", `channel`) tells you without polling, and this is the fallback for a host that cannot receive one.

export interface WatchOptions {
  profileId?: string;
  country?: string;
  type?: string;
  intervalMs?: number;
  signal?: AbortSignal;
  // Called for each change, with the market as it reads now.
  onChange: (changes: StatusChange[], market: SmsMarket | null) => void | Promise<void>;
  onError?: (error: unknown) => void;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const defaultSleep = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });

// Resolves when the signal aborts. A failed read is reported and the next read tries again, so a lost connection does not end the watch.
export async function watchMarket(api: RegistrationApi, options: WatchOptions): Promise<void> {
  const country = options.country ?? 'US';
  const type = options.type ?? 'TEN_DLC';
  const interval = options.intervalMs ?? 30_000;
  const sleep = options.sleep ?? defaultSleep;
  let last: SmsMarket | null | undefined;
  while (!options.signal?.aborted) {
    try {
      const market = await api.getMarket(country, type, options.profileId);
      if (last !== undefined) {
        const changes = diffMarket(last, market);
        if (changes.length > 0) await options.onChange(changes, market);
      }
      last = market;
    } catch (error) {
      options.onError?.(error);
    }
    await sleep(interval, options.signal);
  }
}

export interface WaitOptions {
  profileId?: string;
  intervalMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

// Resolves with the market once its status is one of `statuses`, or null at the timeout.
export async function waitForStatus(api: RegistrationApi, statuses: readonly string[], options: WaitOptions = {}): Promise<SmsMarket | null> {
  const sleep = options.sleep ?? ((ms: number) => defaultSleep(ms, options.signal));
  const now = options.now ?? Date.now;
  const deadline = now() + (options.timeoutMs ?? 10 * 60_000);
  while (!options.signal?.aborted && now() < deadline) {
    const market = await api.getMarket('US', 'TEN_DLC', options.profileId);
    if (market?.status && statuses.includes(market.status)) return market;
    await sleep(options.intervalMs ?? 15_000);
  }
  return null;
}
