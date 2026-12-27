'use client';

import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import type { SessionInfo } from '@/src/api';
import { api, SIGN_IN_REQUIRED } from './api';

// What the console knows about itself: the mode, whether it may write, whether a password is needed. Read once from GET /api/session and shared by every page.

export type { SessionInfo };

interface Value {
  session: SessionInfo | null;
  error: string | null;
  // The presentation view (?view=present): the business view, without test controls.
  present: boolean;
  // Reads the session again. It settles when the answer is in, so a caller can move on once the console knows whether the person is signed in.
  reload: () => Promise<void>;
}

const SessionContext = createContext<Value>({ session: null, error: null, present: false, reload: async () => undefined });

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [present, setPresent] = useState(false);

  useEffect(() => {
    setPresent(new URLSearchParams(window.location.search).get('view') === 'present');
  }, []);

  const reload = useCallback(async () => {
    try {
      setSession(await api<SessionInfo>('/api/session'));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  }, []);

  useEffect(() => {
    void reload();
    // A page that is refused with "sign in first" in the middle of a visit, because the session ran out, tells the shell, which reads the session again and sends the person to the sign in page.
    const refused = () => void reload();
    window.addEventListener(SIGN_IN_REQUIRED, refused);
    return () => window.removeEventListener(SIGN_IN_REQUIRED, refused);
  }, [reload]);

  return <SessionContext.Provider value={{ session, error, present, reload }}>{children}</SessionContext.Provider>;
}

export const useSession = (): Value => useContext(SessionContext);

// A link that keeps the presentation view.
export function useHref(): (path: string) => string {
  const { present } = useSession();
  return (path) => (present ? `${path}${path.includes('?') ? '&' : '?'}view=present` : path);
}
