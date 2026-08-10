/**
 * Authenticated fetch wrapper for admin.17hats.com.
 *
 * Injects the cached session cookie, and transparently re-logs-in and retries
 * once if 17hats rejects the request as unauthenticated.
 */

import { getSession, invalidateSession, SeventeenHatsAuthError } from './session';

export const BASE_URL = 'https://admin.17hats.com';

function resolveUrl(input: string): string {
  return /^https?:\/\//i.test(input) ? input : `${BASE_URL}${input.startsWith('/') ? '' : '/'}${input}`;
}

/**
 * 17hats signals an expired session either with a 401/403 or by redirecting to
 * the login page, so both have to be treated as "re-authenticate and retry".
 */
function isAuthFailure(res: Response): boolean {
  if (res.status === 401 || res.status === 403) return true;

  if (res.status >= 300 && res.status < 400) {
    const location = res.headers.get('location') ?? '';
    return /\/perl\/auth\/login|\/login\b/i.test(location);
  }

  return false;
}

export interface SeventeenHatsFetchInit extends RequestInit {
  /** Set false to disable the automatic re-login + retry. Defaults to true. */
  retryOnAuthFailure?: boolean;
}

/**
 * Drop-in replacement for the old pattern of pasting
 * `Cookie: process.env.SEVENTEENHATS_SESSION_COOKIE` into a fetch call.
 *
 * Note: `redirect` defaults to 'manual' so a redirect to the login page is
 * visible as an auth failure rather than being silently followed. Pass
 * `redirect: 'follow'` explicitly if a call site needs redirects followed.
 */
export async function seventeenHatsFetch(
  input: string,
  init: SeventeenHatsFetchInit = {},
): Promise<Response> {
  const { retryOnAuthFailure = true, ...requestInit } = init;
  const url = resolveUrl(input);

  const send = async (cookie: string): Promise<Response> => {
    const headers = new Headers(requestInit.headers);
    headers.set('Cookie', cookie);

    return fetch(url, {
      redirect: 'manual',
      cache: 'no-store',
      ...requestInit,
      headers,
    });
  };

  const session = await getSession();
  const res = await send(session.cookie);

  if (!retryOnAuthFailure || !isAuthFailure(res)) {
    return res;
  }

  // Session was rejected earlier than its nominal expiry (password change,
  // server-side revocation, forced logout). Mint a new one and retry once.
  await invalidateSession();
  const refreshed = await getSession(true);
  const retried = await send(refreshed.cookie);

  if (isAuthFailure(retried)) {
    throw new SeventeenHatsAuthError(
      `17hats rejected the request as unauthenticated even after a fresh login (HTTP ${retried.status}, ${url}).`,
      retried.status,
    );
  }

  return retried;
}

/** Convenience helper for the common "GET some admin JSON" case. */
export async function seventeenHatsJson<T>(
  input: string,
  init: SeventeenHatsFetchInit = {},
): Promise<T> {
  const res = await seventeenHatsFetch(input, {
    ...init,
    headers: { Accept: 'application/json', ...(init.headers as Record<string, string>) },
  });

  if (!res.ok) {
    throw new Error(`17hats request failed: ${res.status} ${res.statusText} (${input})`);
  }

  return (await res.json()) as T;
}
