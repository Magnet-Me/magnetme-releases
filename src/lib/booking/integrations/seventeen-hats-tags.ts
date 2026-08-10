/**
 * Writes project tags into 17hats.
 *
 * This is what makes Funnel A automatic: applying `Booked Online` plus the
 * package key to the client's EXISTING project pauses `1. Quote` and
 * `WF - Quote …`, starts `2. Payment`, and starts the matching
 * `WF - Invoice …` — all by 17hats' own start/stop tag automation. Verified by
 * hand on 2026-07-31.
 *
 * 17hats has no API for this. Their Zapier key reaches contacts only (probed
 * and confirmed dead), so this replays exactly what their web app does — see
 * docs/booking/17hats-tag-write-capture.md for the capture.
 *
 * ⚠️ EVERYTHING HERE IS BEST-EFFORT. A booking must never fail because a CRM
 * tag could not be written. When this doesn't work the office email already
 * names the tags to add by hand, which is the pre-automation behaviour — so the
 * worst case is the status quo, never a lost booking.
 *
 * SERVER ONLY. Authenticates as the account.
 */

import "server-only";

import {
  ADMIN_HOST,
  getSessionCookie,
  invalidateSession,
  isLoginConfigured,
} from "./seventeen-hats-session";

interface ProjectTag {
  account?: number;
  id?: number;
  tag: string;
}

/** The subset we care about. Every other field is preserved untouched. */
interface Project {
  id: number;
  name?: string;
  tags?: ProjectTag[];
  [key: string]: unknown;
}

const TIMEOUT_MS = 12_000;

export function isTagWriteConfigured(): boolean {
  // ADMIN_HOST always has a value, so the login credentials are the only real
  // requirement. Upstash is optional — without it every cold start logs in
  // again, which works but is needless load on a CRM with no API.
  return isLoginConfigured();
}

/**
 * A 3xx here is the login bounce. These endpoints answer JSON to an
 * authenticated request and redirect an unauthenticated one, and call() sets
 * redirect:"manual" so that arrives as a status rather than as a page of HTML
 * pretending to be data.
 */
function isAuthFailure(response: Response): boolean {
  if (response.status === 401 || response.status === 403) return true;
  return response.status >= 300 && response.status < 400;
}

/**
 * An authenticated admin.17hats.com request.
 *
 * The session is fetched rather than read from an env var, and a rejection is
 * recoverable: if 17hats turns us away, the cached session is dropped, a fresh
 * login runs and the request is retried ONCE. That covers the session dying
 * before its nominal 7-day expiry — a password change, or a logout elsewhere.
 *
 * Note the timeout is per attempt, so a retried call can take up to roughly
 * twice TIMEOUT_MS plus one login. That is still bounded, and it only happens
 * on the rare path where a session was rejected early.
 */
async function call(path: string, init?: RequestInit): Promise<Response> {
  const send = async (cookie: string): Promise<Response> =>
    fetch(`https://${ADMIN_HOST}${path}`, {
      ...init,
      headers: {
        Cookie: cookie,
        "Content-Type": "application/json",
        "X-Requested-With": "XMLHttpRequest",
        Accept: "application/json, text/plain, */*",
        ...(init?.headers ?? {}),
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
      redirect: "manual",
    });

  const response = await send(await getSessionCookie());
  if (!isAuthFailure(response)) return response;

  console.warn(
    `[booking:17hats-tags] Session rejected (${response.status}) on ${path} — ` +
      "logging in again and retrying once.",
  );
  await invalidateSession();
  return send(await getSessionCookie(true));
}

export interface SessionHealth {
  /** False means tags are not being written and need looking at. */
  healthy: boolean;
  /** HTTP status observed, when there was one. */
  status?: number;
  reason: string;
}

/**
 * Can we still log in to 17hats and use it?
 *
 * Before automatic login this answered "has the hand-captured cookie expired
 * yet", which it always eventually had. Now expiry handles itself, and what is
 * left is the failure this cannot fix on its own: the credentials stopping
 * working. A changed password, or two-factor auth being switched on, breaks
 * tag writing exactly as a stale cookie used to — so it is still worth a cron
 * (see /api/cron/17hats-session) to turn that into an email the same day
 * rather than a booking that quietly went untagged.
 *
 * Uses the cheapest authenticated call there is — the same `GET /perl/jobs`
 * the tag writer already depends on — so a pass here means tagging genuinely
 * works, not merely that the host is reachable.
 *
 * Never throws — a monitor that crashes reports nothing.
 */
export async function checkSession(): Promise<SessionHealth> {
  if (!isTagWriteConfigured()) {
    return {
      healthy: false,
      reason: "SEVENTEENHATS_EMAIL / SEVENTEENHATS_PASSWORD not set",
    };
  }
  try {
    const response = await call("/perl/jobs");

    // call() already re-logged-in and retried once. Still being turned away
    // means the login itself is no longer good enough for these endpoints.
    if (isAuthFailure(response)) {
      return {
        healthy: false,
        status: response.status,
        reason:
          `still rejected (${response.status}) after a fresh login — check the ` +
          "credentials, and whether the account now requires two-factor auth",
      };
    }
    if (!response.ok) {
      // Some other failure: 17hats down, rate limiting. Not a login problem,
      // and calling it one would send a misleading alert.
      return {
        healthy: false,
        status: response.status,
        reason: `unexpected status ${response.status} — may be 17hats, not the login`,
      };
    }
    return { healthy: true, status: response.status, reason: "session is live" };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { healthy: false, reason: `request failed: ${message}` };
  }
}

interface JobsPage {
  collection: Project[];
  meta?: { current_page?: number; last_page?: number };
}

async function fetchJobsPage(page?: number): Promise<JobsPage> {
  const response = await call(`/perl/jobs${page ? `?page=${page}` : ""}`);
  if (!response.ok) {
    throw new Error(`GET /perl/jobs responded ${response.status}`);
  }
  const body = (await response.json()) as JobsPage;
  return { collection: body.collection ?? [], meta: body.meta };
}

/**
 * The most recent project belonging to a contact.
 *
 * The lead capture form returns only a contact id, never a project id, so the
 * project has to be found — and /perl/jobs ignores every filter parameter I
 * tried, returning all 2,000+ projects paginated oldest-first (probed
 * 2026-07-31). So this reads the LAST page, where anything created recently
 * lives, and walks backwards a page at a time only if it has to.
 *
 * PAGES_TO_SEARCH bounds it: a project we are tagging was created seconds to
 * weeks ago, and one page is ~350 projects, so the answer is effectively always
 * on the last page. The extra pages are slack, not a real search.
 */
const PAGES_TO_SEARCH = 3;

async function findLatestProject(contactId: string): Promise<Project | null> {
  const wanted = String(contactId);
  const matches = (job: Project): boolean =>
    String((job.client as { id?: unknown } | undefined)?.id ?? "") === wanted;

  const first = await fetchJobsPage();
  const lastPage = first.meta?.last_page ?? 1;

  let found: Project[] = [];
  for (let offset = 0; offset < PAGES_TO_SEARCH; offset += 1) {
    const page = lastPage - offset;
    if (page < 1) break;

    // Page 1 is already in hand when there is only one page.
    const data = page === (first.meta?.current_page ?? 1) ? first : await fetchJobsPage(page);
    found = data.collection.filter(matches);
    if (found.length > 0) break;
  }

  if (found.length === 0) return null;

  // Highest id is the most recently created.
  return found.reduce((latest, job) => (Number(job.id) > Number(latest.id) ? job : latest));
}

/**
 * Adds tags to a project, preserving everything else.
 *
 * The PUT replaces the whole project, so this is deliberately read-modify-write:
 * fetch it, append to `tags`, send it back. Constructing the body from our own
 * data would wipe the calendar, start date, lead source and custom fields —
 * silently, and on a live client record.
 */
export async function applyProjectTags(input: {
  crmContactId: string;
  tags: string[];
  bookingReference: string;
}): Promise<{ applied: boolean; reason?: string }> {
  if (!isTagWriteConfigured()) {
    return { applied: false, reason: "not-configured" };
  }
  if (input.tags.length === 0) return { applied: false, reason: "no-tags" };

  try {
    const project = await findLatestProject(input.crmContactId);
    if (!project) {
      console.error(
        `[booking:17hats-tags] No project found for contact ${input.crmContactId} ` +
          `(${input.bookingReference}). Tags not applied.`,
      );
      return { applied: false, reason: "project-not-found" };
    }

    const existing = Array.isArray(project.tags) ? project.tags : [];
    const have = new Set(existing.map((tag) => tag.tag));
    const toAdd = input.tags.filter((tag) => !have.has(tag));

    if (toAdd.length === 0) {
      // Already tagged — a retry, or Haim got there first. Not a failure.
      return { applied: true };
    }

    // A NEW tag is just {tag}; 17hats resolves or creates it. Existing ones
    // keep their {account, id, tag} shape and are passed through as-is.
    const updated: Project = {
      ...project,
      tags: [...existing, ...toAdd.map((tag) => ({ tag }))],
    };

    const response = await call(`/perl/job/${project.id}`, {
      method: "PUT",
      body: JSON.stringify(updated),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(
        `PUT /perl/job/${project.id} responded ${response.status}: ${detail.slice(0, 200)}`,
      );
    }

    console.info(
      `[booking:17hats-tags] Applied ${toAdd.map((t) => `"${t}"`).join(", ")} ` +
        `to project ${project.id} for ${input.bookingReference}.`,
    );
    return { applied: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    // An expired session no longer reaches here — call() re-logs-in and retries.
    // What does reach here is a login that cannot succeed at all, so point at
    // the credentials rather than at a cookie to re-capture.
    console.error(
      `[booking:17hats-tags] Could not tag ${input.bookingReference}: ${message}. ` +
        "If this mentions login or 2FA, check SEVENTEENHATS_EMAIL / " +
        "SEVENTEENHATS_PASSWORD. The office email tells Haim to add the tags by hand.",
    );
    return { applied: false, reason: message };
  }
}
