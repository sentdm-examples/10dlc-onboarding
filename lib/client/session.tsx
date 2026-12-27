'use client';

import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import type { SessionInfo } from '@/src/api';
import { api } from './api';

// What the console knows about itself: the mode, whether it may write, whether a password is needed. Read once from GET /api/session and shared by every page.

export type { SessionInfo };

interface Value {
  session: SessionInfo | null;
  error: string | null;
  // The presentation view (?view=present): the business view, without test controls.
  present: boolean;
  reload: () => void;
}

const SessionContext = createContext<Value>({ session: null, error: null, present: false, reload: () => undefined });

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [present, setPresent] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    setPresent(new URLSearchParams(window.location.search).get('view') === 'present');
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: tick reloads the session on demand
  useEffect(() => {
    let live = true;
    api<SessionInfo>('/api/session')
      .then((value) => live && setSession(value))
      .catch((failure: unknown) => live && setError(failure instanceof Error ? failure.message : String(failure)));
    return () => {
      live = false;
    };
  }, [tick]);

  return <SessionContext.Provider value={{ session, error, present, reload: () => setTick((n) => n + 1) }}>{children}</SessionContext.Provider>;
}

export const useSession = (): Value => useContext(SessionContext);

// A link that keeps the presentation view.
export function useHref(): (path: string) => string {
  const { present } = useSession();
  return (path) => (present ? `${path}${path.includes('?') ? '&' : '?'}view=present` : path);
}
