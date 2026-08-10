/**
 * Automatic 17hats login with a Redis-backed session cache.
 *
 * Replaces the hand-pasted SEVENTEENHATS_SESSION_COOKIE env var: the session
 * cookie is minted on demand by logging in, then cached in Upstash so that
 * concurrent/subsequent invocations reuse it instead of logging in again.
 *
 * 17hats sessions have a hard 7-day expiry that is NOT extended by activity,
 * so the cache refreshes ahead of that deadline rather than waiting for a 401.
 */

import * as redis from './upstash';

export const LOGIN_URL = 'https://admin.17hats.com/perl/auth/login';

const SESSION_KEY = 'seventeenhats:session:v1';
const LOCK_KEY = 'seventeenhats:session:lock:v1';

/** Hard server-side lifetime of a 17hats session. */
const HARD_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Treat a session as stale this long before the hard expiry, so we re-login early. */
const REFRESH_MARGIN_MS = 12 * 60 * 60 * 1000;
/** Redis TTL, kept below the hard expiry so a stale entry can never outlive the session. */
const REDIS_TTL_SECONDS = 6 * 24 * 60 * 60;

const LOCK_TTL_SECONDS = 30;
const LOCK_WAIT_MS = 10_000;
const LOCK_POLL_INTERVAL_MS = 250;

export interface SeventeenHatsSession {
  /** Ready-to-send Cookie header value. */
  cookie: string;
  plackSession: string;
  suitesetup?: string;
  /** Epoch millis when this session was minted. */
  obtainedAt: number;
  /** Epoch millis when 17hats will hard-expire this session. */
  expiresAt: number;
}

export class SeventeenHatsAuthError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'SeventeenHatsAuthError';
    this.status = status;
  }
}

/**
 * Per-instance cache. A warm serverless container reuses this and skips the
 * Redis round-trip entirely.
 */
let memoryCache: SeventeenHatsSession | null = null;
/** De-duplicates concurrent getSession() calls inside a single instance. */
let inFlight: Promise<SeventeenHatsSession> | null = null;

function credentials(): { login: string; password: string; timezone: string } {
  const login = process.env.SEVENTEENHATS_EMAIL;
  const password = process.env.SEVENTEENHATS_PASSWORD;

  if (!login || !password) {
    throw new SeventeenHatsAuthError(
      'SEVENTEENHATS_EMAIL and SEVENTEENHATS_PASSWORD must be set. ' +
        'These replace the old SEVENTEENHATS_SESSION_COOKIE variable.',
    );
  }

  return {
    login,
    password,
    timezone: process.env.SEVENTEENHATS_TIMEZONE || 'Australia/Melbourne',
  };
}

function isFresh(session: SeventeenHatsSession | null): session is SeventeenHatsSession {
  if (!session) return false;
  return Date.now() < session.expiresAt - REFRESH_MARGIN_MS;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Reads Set-Cookie headers across runtimes. Node 18+/undici and modern edge
 * runtimes expose getSetCookie(); older ones need the raw() escape hatch or
 * fall back to the (lossy) joined header.
 */
function readSetCookies(res: Response): string[] {
  const headers = res.headers as Headers & {
    getSetCookie?: () => string[];
    raw?: () => Record<string, string[]>;
  };

  if (typeof headers.getSetCookie === 'function') {
    return headers.getSetCookie();
  }

  if (typeof headers.raw === 'function') {
    return headers.raw()['set-cookie'] ?? [];
  }

  const joined = res.headers.get('set-cookie');
  if (!joined) return [];

  // Split on commas that precede a `name=` pair, so `Expires=Mon, 01 Jan ...`
  // is not treated as a cookie boundary.
  return joined.split(/,\s*(?=[^;,\s]+=)/);
}

function parseCookieJar(setCookieHeaders: string[]): Map<string, string> {
  const jar = new Map<string, string>();

  for (const header of setCookieHeaders) {
    const [pair] = header.split(';');
    const separator = pair.indexOf('=');
    if (separator === -1) continue;

    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();

    // A deletion (empty value) should not overwrite a real cookie.
    if (name && value) jar.set(name, value);
  }

  return jar;
}

/** Performs the actual login round-trip. Exported for targeted testing. */
export async function login(): Promise<SeventeenHatsSession> {
  const { login: authLogin, password, timezone } = credentials();

  const res = await fetch(LOGIN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/plain, */*',
      Origin: 'https://admin.17hats.com',
      Referer: 'https://admin.17hats.com/',
    },
    body: JSON.stringify({
      auth_login: authLogin,
      auth_password: password,
      timezone,
    }),
    // We want the Set-Cookie headers off the login response itself, not off
    // whatever it redirects to.
    redirect: 'manual',
    cache: 'no-store',
  });

  const jar = parseCookieJar(readSetCookies(res));
  const plackSession = jar.get('plack_session');
  const suitesetup = jar.get('suitesetup');

  if (!plackSession) {
    throw new SeventeenHatsAuthError(
      `17hats login did not return a plack_session cookie (HTTP ${res.status}). ` +
        'Check SEVENTEENHATS_EMAIL / SEVENTEENHATS_PASSWORD, and whether the ' +
        'account now requires two-factor authentication.',
      res.status,
    );
  }

  const parts = [`plack_session=${plackSession}`];
  if (suitesetup) parts.push(`suitesetup=${suitesetup}`);

  const obtainedAt = Date.now();

  return {
    cookie: parts.join('; '),
    plackSession,
    suitesetup,
    obtainedAt,
    expiresAt: obtainedAt + HARD_TTL_MS,
  };
}

async function readCachedSession(): Promise<SeventeenHatsSession | null> {
  try {
    const raw = await redis.get(SESSION_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as SeventeenHatsSession;
    return parsed.cookie && parsed.expiresAt ? parsed : null;
  } catch {
    // A cache miss must never be fatal — we can always log in again.
    return null;
  }
}

async function writeCachedSession(session: SeventeenHatsSession): Promise<void> {
  try {
    await redis.setEx(SESSION_KEY, JSON.stringify(session), REDIS_TTL_SECONDS);
  } catch {
    // Losing the write only costs an extra login next time.
  }
}

async function loginWithLock(): Promise<SeventeenHatsSession> {
  let holdsLock = false;

  try {
    holdsLock = await redis.setNxEx(LOCK_KEY, String(Date.now()), LOCK_TTL_SECONDS);
  } catch {
    // If Redis is unreachable, fall through and log in unlocked.
    holdsLock = true;
  }

  if (!holdsLock) {
    // Another invocation is logging in — wait for it to publish the session
    // rather than duplicating the login.
    const deadline = Date.now() + LOCK_WAIT_MS;

    while (Date.now() < deadline) {
      await sleep(LOCK_POLL_INTERVAL_MS);

      const cached = await readCachedSession();
      if (isFresh(cached)) {
        memoryCache = cached;
        return cached;
      }
    }
    // Lock holder died or is slow; log in ourselves rather than failing.
  }

  try {
    const session = await login();
    memoryCache = session;
    await writeCachedSession(session);
    return session;
  } finally {
    if (holdsLock) {
      try {
        await redis.del(LOCK_KEY);
      } catch {
        // The lock's TTL will clear it.
      }
    }
  }
}

/**
 * Returns a usable 17hats session, logging in only when necessary.
 *
 * @param forceRefresh Skip all caches and mint a brand new session. Use this
 *   after 17hats rejects a request as unauthenticated.
 */
export async function getSession(forceRefresh = false): Promise<SeventeenHatsSession> {
  if (forceRefresh) {
    memoryCache = null;
    inFlight = null;
  } else {
    if (isFresh(memoryCache)) return memoryCache;
    if (inFlight) return inFlight;
  }

  const request = (async () => {
    if (!forceRefresh) {
      const cached = await readCachedSession();
      if (isFresh(cached)) {
        memoryCache = cached;
        return cached;
      }
    }

    return loginWithLock();
  })();

  inFlight = request;

  try {
    return await request;
  } finally {
    if (inFlight === request) inFlight = null;
  }
}

/** Drops the cached session everywhere, forcing a fresh login next time. */
export async function invalidateSession(): Promise<void> {
  memoryCache = null;
  inFlight = null;

  try {
    await redis.del(SESSION_KEY);
  } catch {
    // Best effort — the in-memory clear plus TTL is enough.
  }
}

/** Convenience for call sites that only ever wanted the cookie string. */
export async function getSessionCookie(): Promise<string> {
  return (await getSession()).cookie;
}
