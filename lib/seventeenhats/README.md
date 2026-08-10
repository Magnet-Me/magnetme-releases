# 17hats automatic login

Replaces the manually-pasted `SEVENTEENHATS_SESSION_COOKIE` environment variable
with an automatic login that mints and caches the session cookie itself.

A 17hats session has a **hard 7-day expiry that activity does not extend**, so a
pasted cookie breaks every week. This module logs in on demand, caches the
session in Upstash Redis, and refreshes it ahead of that deadline.

## Environment variables

Remove:

```
SEVENTEENHATS_SESSION_COOKIE     # no longer used — delete from Vercel
```

Add:

| Variable | Required | Notes |
| --- | --- | --- |
| `SEVENTEENHATS_EMAIL` | yes | The 17hats login email (`auth_login`). |
| `SEVENTEENHATS_PASSWORD` | yes | The 17hats password (`auth_password`). |
| `SEVENTEENHATS_TIMEZONE` | no | Sent as `timezone`. Defaults to `Australia/Melbourne`. |
| `KV_REST_API_URL` | yes | Already provisioned by Upstash. |
| `KV_REST_API_TOKEN` | yes | Already provisioned by Upstash. |

## Usage

The common case — replace the old manual cookie header:

```ts
// Before
const res = await fetch('https://admin.17hats.com/perl/some/endpoint', {
  headers: { Cookie: process.env.SEVENTEENHATS_SESSION_COOKIE! },
});

// After
import { seventeenHatsFetch } from '@/lib/seventeenhats';

const res = await seventeenHatsFetch('/perl/some/endpoint');
```

`seventeenHatsFetch` accepts a path (resolved against `https://admin.17hats.com`)
or an absolute URL, plus the usual `RequestInit`. There's a JSON shorthand too:

```ts
import { seventeenHatsJson } from '@/lib/seventeenhats';

const contacts = await seventeenHatsJson<Contact[]>('/perl/contacts/list');
```

If a call site genuinely just needs the cookie string:

```ts
import { getSessionCookie } from '@/lib/seventeenhats';

const cookie = await getSessionCookie();
```

## How it works

1. **Login** — `POST https://admin.17hats.com/perl/auth/login` with JSON
   `{ auth_login, auth_password, timezone }`. The response's `Set-Cookie`
   headers carry `plack_session` (required) and `suitesetup` (optional), which
   are combined into a single `Cookie` header value.
2. **Cache** — the session is stored in Upstash under `seventeenhats:session:v1`
   with a **6-day** Redis TTL, so a cached entry can never outlive the 7-day
   server-side expiry. A per-instance memory cache sits in front of Redis so a
   warm container doesn't even make a Redis round-trip.
3. **Refresh-ahead** — a session is treated as stale 12 hours before its hard
   expiry, so it's replaced during normal traffic rather than failing mid-request.
4. **Stampede control** — before logging in, an invocation takes a 30-second
   Redis lock (`SET ... NX EX`). Losers poll for up to 10 seconds for the winner
   to publish the session instead of issuing their own login. If the lock holder
   dies, the losers log in themselves rather than failing.
5. **Reactive retry** — if 17hats rejects a request with 401/403, or redirects to
   the login page (password change, revoked session), the cache is invalidated,
   a fresh login runs, and the request is retried **once**.

Redis being unreachable is never fatal: every cache read/write is best-effort and
falls back to logging in directly.

## Notes and caveats

- **Redirects**: `seventeenHatsFetch` defaults to `redirect: 'manual'` so that a
  redirect to the login page is detectable as an auth failure instead of being
  silently followed. Pass `redirect: 'follow'` on call sites that need it.
- **Two-factor auth**: if the 17hats account has 2FA enabled, the login POST will
  not return `plack_session` and a `SeventeenHatsAuthError` is thrown with a
  message pointing at this. Automatic login requires 2FA to be off for this account.
- **Node 18+ / edge**: uses global `fetch` and `Headers.getSetCookie()`, with
  fallbacks for runtimes that only expose `raw()` or a joined `set-cookie` header.
- **Imports**: the internal relative imports are extensionless, which is what
  bundlers (Next.js, webpack, turbopack, esbuild, tsup) and
  `moduleResolution: "bundler"` expect. If your `tsconfig.json` uses
  `moduleResolution: "node16"`/`"nodenext"`, add `.js` extensions to the three
  relative imports in `index.ts`, `client.ts`, and `session.ts`.
- **Credentials**: the password now lives in the environment. It is only ever
  sent to `admin.17hats.com`, and never written to Redis — only the resulting
  session cookie is cached.
