import { createHmac, scryptSync, timingSafeEqual } from 'node:crypto';
import { isSecure } from './http';

// The console has one shared password (CONSOLE_PASSWORD) and no accounts. The cookie holds the time it expires and a signature over it, so it names nobody and carries
// nothing else. It is HttpOnly, SameSite=Lax and Secure on https.

export const SESSION_COOKIE = 'onboarding_session';
export const SESSION_MS = 12 * 60 * 60_000;

const DOMAIN = '10dlc-onboarding:session:v1';

export interface SessionCodec {
  issue(req: Request, now: number): string;
  clear(req: Request): string;
  valid(cookieHeader: string | null | undefined, now: number): boolean;
}

const flags = (req: Request, maxAgeSeconds: number): string => `HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${isSecure(req) ? '; Secure' : ''}`;

function readCookie(header: string | null | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return undefined;
}

export function createSessionCodec(secret: string): SessionCodec {
  const sign = (payload: string): string => createHmac('sha256', secret).update(`${DOMAIN}\n${payload}`).digest('base64url');
  return {
    issue(req, now) {
      const expires = String(now + SESSION_MS);
      return `${SESSION_COOKIE}=${expires}.${sign(expires)}; ${flags(req, SESSION_MS / 1000)}`;
    },
    clear: (req) => `${SESSION_COOKIE}=; ${flags(req, 0)}`,
    valid(header, now) {
      const [expires, signature, extra] = (readCookie(header, SESSION_COOKIE) ?? '').split('.');
      if (!expires || !signature || extra !== undefined || !/^\d{1,16}$/.test(expires) || Number(expires) <= now) return false;
      const expected = Buffer.from(sign(expires));
      const given = Buffer.from(signature);
      return expected.length === given.length && timingSafeEqual(expected, given);
    },
  };
}

// Compares two passwords without leaking where they differ, by deriving a key from each with scrypt, a password hash that is expensive to compute, and comparing the keys.
export function samePassword(given: string, expected: string): boolean {
  const a = scryptSync(given.slice(0, 1024), DOMAIN, 32);
  const b = scryptSync(expected.slice(0, 1024), DOMAIN, 32);
  return timingSafeEqual(a, b);
}
