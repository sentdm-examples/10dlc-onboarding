'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { api, messageOf } from '@/lib/client/api';
import { useSession } from '@/lib/client/session';

export function SignInForm() {
  const router = useRouter();
  const { reload } = useSession();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/session', { method: 'POST', body: { password } });
      await reload();
      router.push('/');
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="band pad stack narrow-page">
      <h1>Sign in</h1>
      <p className="lede">This console shows registrations of your account, so it asks for the password set in CONSOLE_PASSWORD.</p>
      <form className="card stack" onSubmit={submit}>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input id="password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required aria-invalid={error ? true : undefined} aria-describedby={error ? 'password-error' : undefined} />
        </div>
        {error && (
          <p role="alert" id="password-error" className="notice bad">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="submit" className="btn primary" disabled={busy || password === ''}>
            Sign in
          </button>
        </div>
      </form>
    </div>
  );
}
