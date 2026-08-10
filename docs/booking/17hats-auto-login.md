# 17hats automatic login

Replaces `SEVENTEENHATS_SESSION_COOKIE` — the `plack_session` value captured by
hand from DevTools — with a login the app performs itself.

The captured cookie has a **hard 7-day lifetime that requests do not extend**.
When it lapsed, `applyProjectTags` started failing with 302/401, Funnel A stopped
tagging, and the fallback ("the office email tells Haim to add the tags by hand")
became the normal path until someone noticed and re-captured. That is the failure
this removes.

## What changed

| File | Change |
| --- | --- |
| `src/lib/booking/integrations/seventeen-hats-session.ts` | **New.** Logs in, caches the session in Upstash, hands out the Cookie header. |
| `src/lib/booking/integrations/seventeen-hats-tags.ts` | `call()` now fetches the session instead of reading an env var, and retries once after re-logging-in. `checkSession()` and `isTagWriteConfigured()` updated. |

`seventeen-hats-adapter.ts` is **untouched** and must stay that way. It posts to
the public lead capture form on `magnetme.17hats.com`, which takes no cookie at
all — a different host with a separate session from `admin.17hats.com`.

## Environment variables

Remove, once deployed:

```
SEVENTEENHATS_SESSION_COOKIE
```

Add:

| Variable | Required | Notes |
| --- | --- | --- |
| `SEVENTEENHATS_EMAIL` | yes | The 17hats login (`auth_login`). |
| `SEVENTEENHATS_PASSWORD` | yes | The password (`auth_password`). Full account access — treat exactly as the cookie was treated. |
| `SEVENTEENHATS_TIMEZONE` | no | Sent as `timezone`. Defaults to `Australia/Melbourne`. |
| `SEVENTEENHATS_ADMIN_HOST` | no | Defaults to `admin.17hats.com`. |
| `KV_REST_API_URL` | no | Already provisioned. Without it, every cold start logs in again. |
| `KV_REST_API_TOKEN` | no | As above. |

Unchanged: `SEVENTEENHATS_HOST`, `_FORM_TOKEN`, `_QUESTION_MAP`, `_ACCEPT_*` —
all belong to the lead capture form and are not involved here.

**Order matters.** Deploy the code first, then delete
`SEVENTEENHATS_SESSION_COOKIE`. Until the new code is live, that variable is
still what keeps tagging working.

## How it works

1. **Login** — `POST https://admin.17hats.com/perl/auth/login` with
   `{ auth_login, auth_password, timezone }`. The response's `Set-Cookie` headers
   carry `plack_session` (the credential) and `suitesetup`, assembled into one
   Cookie header value.
2. **Cache** — stored in Upstash under `seventeenhats:session:v1` with a **6-day**
   TTL, kept below the 7-day server-side expiry so a cached entry can never
   outlive the session it describes. A module-scope cache sits in front of Redis,
   so a warm container does no I/O at all.
3. **Refresh-ahead** — a session is treated as stale 12 hours before its hard
   expiry, so it is replaced during ordinary traffic rather than mid-booking.
4. **One login at a time** — before logging in, a container takes a 30-second
   Redis lock (`SET … NX EX`). Losers wait up to 10s for the winner to publish
   instead of each hitting 17hats. If the holder dies, they log in anyway rather
   than fail.
5. **Retry once** — if 17hats answers 401/403 or redirects to login, the cached
   session is dropped, a fresh login runs, and the request is retried once. This
   covers a session dying early (password change, logout elsewhere).

Redis is optional throughout: every read and write is best-effort, and losing it
costs an extra login, never a tag write.

## What still needs a human

Automatic login cannot recover from the credentials themselves going bad, so
`checkSession()` is still worth its cron (`/api/cron/17hats-session`). Its meaning
has changed — it used to mean "has the cookie expired yet" (inevitable, weekly);
it now means "can we still log in" (rare, and genuinely needs Haim).

Two cases it will report:

- **Password changed** — update `SEVENTEENHATS_PASSWORD` in Vercel.
- **Two-factor auth switched on** — automatic login cannot pass 2FA. Either keep
  2FA off for this account, or the integration needs a different approach.

⚠️ If the cron's alert email says "re-capture the cookie", update that wording —
there is no cookie to re-capture any more.

## Verified

Both files typecheck under `tsc --strict`. Behaviour was exercised against a
mocked admin panel (21 checks), covering: the login payload shape, cookie
assembly from both `Set-Cookie` headers, session reuse across calls, the
read-modify-write preserving `calendar_id` / `start_date` / `lead_source` /
`custom_fields` and existing `{account, id, tag}` entries, a mid-life session
revocation recovering via one re-login, already-tagged writing nothing, bad
credentials returning `applied: false` rather than throwing, and Redis being
unreachable.

Not verified against the live 17hats endpoint — the login request shape came from
the task description, not from a capture. Worth confirming against a real login
the way `docs/booking/17hats-capture-procedure.md` documents for the lead form.
