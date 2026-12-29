'use client';

import { usePathname, useRouter } from 'next/navigation';
import { type ReactNode, useEffect } from 'react';
import { SessionProvider, useHref, useSession } from '@/lib/client/session';
import { api } from '@/lib/client/api';

const NAV = [
  { href: '/', label: 'Status' },
  { href: '/onboard', label: 'Register' },
  { href: '/checklist', label: 'Checklist' },
  { href: '/campaigns', label: 'Campaigns' },
  { href: '/activity', label: 'Activity' },
];

function Topbar() {
  const path = usePathname();
  const href = useHref();
  const router = useRouter();
  const { session, present, reload } = useSession();

  async function signOut() {
    await api('/api/session', { method: 'DELETE' }).catch(() => undefined);
    await reload();
    router.push('/sign-in');
  }

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand">
          <span className="logo" aria-hidden="true">
            <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
              <path d="M5 12l5 5 9-10" />
            </svg>
          </span>
          <a href={href('/')}>{session?.name ?? '10DLC onboarding'}</a>
          {session && !present && (
            <span className={`mode ${session.mode}`} data-testid="mode" role="status">
              {session.mode === 'demo' ? 'Demo: mock of Sent' : session.mode === 'live' ? (session.sandboxWrites ? 'Sandbox: nothing is filed' : 'Read only') : 'No key set'}
            </span>
          )}
        </div>
        <nav className="top-nav" aria-label="Main">
          {NAV.map((item) => (
            <a key={item.href} className="nav-link" href={href(item.href)} aria-current={(item.href === '/' ? path === '/' : path.startsWith(item.href)) ? 'page' : undefined}>
              {item.label}
            </a>
          ))}
        </nav>
        {session?.authRequired && session.signedIn && (
          <button type="button" className="btn ghost small" onClick={signOut}>
            Sign out
          </button>
        )}
      </div>
    </header>
  );
}

function Gate({ children }: { children: ReactNode }) {
  const { session, error } = useSession();
  const path = usePathname();
  const router = useRouter();
  const needsSignIn = Boolean(session?.authRequired && !session.signedIn && !session.locked);

  useEffect(() => {
    if (needsSignIn && path !== '/sign-in') router.replace('/sign-in');
  }, [needsSignIn, path, router]);

  if (error) {
    return (
      <div className="band pad">
        <h1>The console could not start</h1>
        <p role="alert">{error}</p>
      </div>
    );
  }
  // A page reads the account as soon as it shows, so it waits until the console knows whether a password is needed. Otherwise a visitor without a session would send a
  // request that is refused, and the browser would log it as an error, before being sent to the sign in page.
  if (!session) return <div className="band pad muted" role="status">Reading the console settings.</div>;
  if (session.locked) {
    return (
      <div className="band pad stack">
        <h1>Set a password first</h1>
        <p>
          A real key is set and no password is. The console would show your sender profiles to anyone who finds its address. Set <code>CONSOLE_PASSWORD</code> and <code>SESSION_SECRET</code>, then restart it. To look at an account from your own machine, run{' '}
          <code>npm run board</code>, which only reads.
        </p>
      </div>
    );
  }
  if (needsSignIn && path !== '/sign-in') return <div className="band pad muted">Opening the sign in page.</div>;
  return <>{children}</>;
}

function Footer() {
  const { session } = useSession();
  if (!session) return <footer className="foot" />;
  return (
    <footer className="foot">
      <p className="muted">
        {session.mode === 'demo'
          ? 'Runs on a local stand in for Sent. Set SENT_DM_API_KEY to use your account.'
          : session.mode === 'live'
            ? session.sandboxWrites
              ? 'Sandbox: a registration is sent to Sent with sandbox true, so Sent validates it and nothing is filed or changed in your account.'
              : 'Read only: this console never files or changes a registration in your account.'
            : 'Set SENT_DM_API_KEY to read your account, or run npm run demo to try it offline.'}
      </p>
    </footer>
  );
}

export function Shell({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <a className="skip-link" href="#main">
        Skip to the content
      </a>
      <div className="app">
        <Topbar />
        <main id="main" tabIndex={-1} className="frame">
          <Gate>{children}</Gate>
        </main>
        <Footer />
      </div>
    </SessionProvider>
  );
}
