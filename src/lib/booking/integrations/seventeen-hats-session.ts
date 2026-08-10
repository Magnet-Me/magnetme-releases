/**
 * Logs in to admin.17hats.com and keeps the session alive.
 *
 * Replaces SEVENTEENHATS_SESSION_COOKIE, which was a cookie captured by hand
 * from DevTools. That cookie has a HARD 7-day lifetime that requests do not
 * extend, so it lapsed every week and tag writing silently reverted to
 * "Haim adds the tags by hand" until someone noticed and re-captured it.
 *
 * 17hats still has no API. This replays the login their own web app performs:
 *
 *   POST https://admin.17hats.com/perl/auth/login
 *   Content-Type: application/json
 *   { "auth_login": "...", "auth_password": "...", "timezone": "Australia/Melbourne" }
 *
 * The response carries the session as Set-Cookie headers: `plack_session`
 * (the credential) and `suitesetup` (sent back alongside it, as a browser
 * would). Those are assembled into a ready-to-send Cookie header value.
 *
 * The session is cached in Upstash so every serverless invocation does not log
 * in again. Two caches sit in front of 17hats:
 *
 *   module scope   a warm Vercel container reuses the session with no I/O.
 *   Upstash        shared across containers and cold starts.
 *
 * ⚠️ BEST-EFFORT, like everything on this path. Redis being unreachable never
 * fails a call — it only costs an extra login. The one thing that genuinely
 * cannot be worked around is bad credentials, which throw so the caller can
 * log it and fall back to the office email.
 *
 * SERVER ONLY. Reads account credentials.
 */

import "server-only";

/**
 * The 17hats ADMIN host — deliberately not SEVENTEENHATS_HOST.
 *
 * 17hats splits across two hostnames and they hold SEPARATE sessions:
 *
 *   magnetme.17hats.com   the account subdomain. Serves the public lead
 *                         capture form, which needs no cookie at all. This
 *                         is what SEVENTEENHATS_HOST holds, and what
 *                         seventeen-hats-adapter.ts correctly uses.
 *   admin.17hats.com      the logged-in back office. Owns /perl/auth/login,
 *                         /perl/jobs and /perl/job/<id>, and issues its own
 *                         plack_session.
 *
 * Overridable in case 17hats moves it, but the default is the right answer.
 * Exported so seventeen-hats-tags.ts builds its URLs from the same value —
 * logging in to one host and calling another would be a confusing bug.
 */
export const ADMIN_HOST = process.env.SEVENTEENHATS_ADMIN_HOST ?? "admin.17hats.com";

/**
 * The 17hats login. Full account access — never commit these, and never paste
 * them into a chat. Set them in .env.local and in Vercel's env vars.
 */
const LOGIN_EMAIL = process.env.SEVENTEENHATS_EMAIL;
const LOGIN_PASSWORD = process.env.SEVENTEENHATS_PASSWORD;
/** Sent with the login exactly as the browser form does. */
const LOGIN_TIMEZONE = process.env.SEVENTEENHATS_TIMEZONE ?? "Australia/Melbourne";

const REDIS_URL = process.env.KV_REST_API_URL;
const REDIS_TOKEN = process.env.KV_REST_API_TOKEN;

const SESSION_KEY = "seventeenhats:session:v1";
const LOCK_KEY = "seventeenhats:session:lock:v1";

/** 17hats' hard session lifetime. Activity does not extend it. */
const HARD_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * Re-login this long before the hard expiry. Without a margin a session would
 * be replaced only once 17hats had already rejected something, which turns a
 * predictable weekly event into a failed tag write on a real booking.
 */
const REFRESH_MARGIN_MS = 12 * 60 * 60 * 1000;
/**
 * Redis TTL, deliberately shorter than HARD_TTL_MS. A cached entry can then
 * never outlive the session it describes, even if a clock is wrong.
 */
const REDIS_TTL_SECONDS = 6 * 24 * 60 * 60;

const LOGIN_TIMEOUT_MS = 15_000;
const LOCK_TTL_SECONDS = 30;
const LOCK_WAIT_MS = 10_000;
const LOCK_POLL_MS = 250;

export class SeventeenHatsLoginError extends Error {
  readonly status?: number;

  constructor(message: string, status?: number) {
    super(message);
    this.name = "SeventeenHatsLoginError";
    this.status = status;
  }
}

interface CachedSession {
  /** Ready-to-send Cookie header value, e.g. "plack_session=…; suitesetup=…". */
  cookie: string;
  /** Epoch ms when 17hats will hard-expire this session. */
  expiresAt: number;
}

export function isLoginConfigured(): boolean {
  return Boolean(LOGIN_EMAIL && LOGIN_PASSWORD);
}

/* ------------------------------------------------------------------ Upstash */

/**
 * Minimal Upstash REST calls, rather than the @upstash/redis package.
 *
 * Three commands are all this needs, and every one of them is optional — so a
 * dependency (and its failure modes) would buy nothing here.
 */
async function redis<T>(command: (string | number)[]): Promise<T | null> {
  if (!REDIS_URL || !REDIS_TOKEN) return null;

  const response = await fetch(REDIS_URL.replace(/\/+$/, ""), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${REDIS_TOKEN}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(command),
    cache: "no-store",
  });

  if (!response.ok) throw new Error(`Upstash responded ${response.status}`);

  const body = (await response.json()) as { result?: T; error?: string };
  if (body.error) throw new Error(`Upstash: ${body.error}`);

  return body.result ?? null;
}

async function readCache(): Promise<CachedSession | null> {
  try {
    const raw = await redis<string>(["GET", SESSION_KEY]);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as CachedSession;
    return parsed?.cookie && parsed?.expiresAt ? parsed : null;
  } catch (error) {
    // A cache miss is never fatal — worst case we log in again.
    console.warn(`[booking:17hats-session] Could not read cached session: ${describe(error)}`);
    return null;
  }
}

async function writeCache(session: CachedSession): Promise<void> {
  try {
    await redis(["SET", SESSION_KEY, JSON.stringify(session), "EX", REDIS_TTL_SECONDS]);
  } catch (error) {
    console.warn(`[booking:17hats-session] Could not cache session: ${describe(error)}`);
  }
}

/* ------------------------------------------------------------------- login */

/**
 * Reads Set-Cookie across runtimes. Node 18+ and the Vercel edge runtime both
 * expose getSetCookie(); the fallbacks cover anything that does not, since a
 * single joined `set-cookie` string cannot be split naively (cookie Expires
 * attributes contain commas).
 */
function readSetCookies(response: Response): string[] {
  const headers = response.headers as Headers & {
    getSetCookie?: () => string[];
    raw?: () => Record<string, string[]>;
  };

  if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
  if (typeof headers.raw === "function") return headers.raw()["set-cookie"] ?? [];

  const joined = response.headers.get("set-cookie");
  return joined ? joined.split(/,\s*(?=[^;,\s]+=)/) : [];
}

function parseCookies(setCookies: string[]): Map<string, string> {
  const jar = new Map<string, string>();

  for (const header of setCookies) {
    const [pair] = header.split(";");
    const separator = pair.indexOf("=");
    if (separator === -1) continue;

    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    // An empty value is a deletion and must not overwrite a real cookie.
    if (name && value) jar.set(name, value);
  }

  return jar;
}

async function login(): Promise<CachedSession> {
  if (!isLoginConfigured()) {
    throw new SeventeenHatsLoginError(
      "SEVENTEENHATS_EMAIL and SEVENTEENHATS_PASSWORD are not set (they replaced " +
        "SEVENTEENHATS_SESSION_COOKIE).",
    );
  }

  const response = await fetch(`https://${ADMIN_HOST}/perl/auth/login`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Requested-With": "XMLHttpRequest",
      Accept: "application/json, text/plain, */*",
      Origin: `https://${ADMIN_HOST}`,
      Referer: `https://${ADMIN_HOST}/`,
    },
    body: JSON.stringify({
      auth_login: LOGIN_EMAIL,
      auth_password: LOGIN_PASSWORD,
      timezone: LOGIN_TIMEZONE,
    }),
    // The session arrives on the login response itself. Following a redirect
    // would hand back the landing page's headers instead.
    redirect: "manual",
    signal: AbortSignal.timeout(LOGIN_TIMEOUT_MS),
    cache: "no-store",
  });

  const jar = parseCookies(readSetCookies(response));
  const plackSession = jar.get("plack_session");
  const suitesetup = jar.get("suitesetup");

  if (!plackSession) {
    // A wrong password and an account that has since turned on two-factor auth
    // look identical from here: a response with no session cookie.
    throw new SeventeenHatsLoginError(
      `17hats login returned no plack_session (HTTP ${response.status}). Check ` +
        "SEVENTEENHATS_EMAIL / SEVENTEENHATS_PASSWORD, and whether the account " +
        "now requires two-factor authentication — automatic login cannot pass 2FA.",
      response.status,
    );
  }

  const parts = [`plack_session=${plackSession}`];
  if (suitesetup) parts.push(`suitesetup=${suitesetup}`);

  return { cookie: parts.join("; "), expiresAt: Date.now() + HARD_TTL_MS };
}

/* ------------------------------------------------------------------- cache */

/** Warm-container cache. */
let memoryCache: CachedSession | null = null;
/** Collapses concurrent callers inside one container into a single login. */
let inFlight: Promise<CachedSession> | null = null;

function isFresh(session: CachedSession | null): session is CachedSession {
  return Boolean(session && Date.now() < session.expiresAt - REFRESH_MARGIN_MS);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Logs in, but only one caller at a time across the whole deployment.
 *
 * Bookings arrive in bursts and Vercel answers them on separate containers, so
 * without this a single expiry would fire a dozen simultaneous logins at a CRM
 * that has no API and no stated rate limit. Losers of the lock wait for the
 * winner to publish rather than issuing their own.
 */
async function loginWithLock(): Promise<CachedSession> {
  let holdsLock: boolean;
  try {
    holdsLock = (await redis<string>(["SET", LOCK_KEY, "1", "NX", "EX", LOCK_TTL_SECONDS])) === "OK";
  } catch {
    // No Redis, no coordination — logging in unlocked still works.
    holdsLock = true;
  }

  if (!holdsLock) {
    const deadline = Date.now() + LOCK_WAIT_MS;
    while (Date.now() < deadline) {
      await sleep(LOCK_POLL_MS);

      const cached = await readCache();
      if (isFresh(cached)) {
        memoryCache = cached;
        return cached;
      }
    }
    // The lock holder died or is slow. Logging in ourselves is better than
    // failing a tag write for want of a lock.
  }

  try {
    const session = await login();
    memoryCache = session;
    await writeCache(session);
    return session;
  } finally {
    if (holdsLock) {
      try {
        await redis(["DEL", LOCK_KEY]);
      } catch {
        // The lock's own TTL clears it.
      }
    }
  }
}

/**
 * The Cookie header value for an authenticated admin.17hats.com request.
 *
 * @param forceRefresh Skip every cache and log in again. Pass this after 17hats
 *   has rejected a request, which means the session died before its nominal
 *   expiry (password change, or a logout elsewhere).
 */
export async function getSessionCookie(forceRefresh = false): Promise<string> {
  if (forceRefresh) {
    memoryCache = null;
    inFlight = null;
  } else {
    if (isFresh(memoryCache)) return memoryCache.cookie;
    if (inFlight) return (await inFlight).cookie;
  }

  const request = (async () => {
    if (!forceRefresh) {
      const cached = await readCache();
      if (isFresh(cached)) {
        memoryCache = cached;
        return cached;
      }
    }
    return loginWithLock();
  })();

  inFlight = request;
  try {
    return (await request).cookie;
  } finally {
    if (inFlight === request) inFlight = null;
  }
}

/** Drops the cached session everywhere, so the next call logs in again. */
export async function invalidateSession(): Promise<void> {
  memoryCache = null;
  inFlight = null;

  try {
    await redis(["DEL", SESSION_KEY]);
  } catch {
    // Clearing the in-memory copy is enough to force a fresh login here; other
    // containers will hit the same rejection and clear their own.
  }
}
