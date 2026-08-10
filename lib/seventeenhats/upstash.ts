/**
 * Minimal Upstash Redis REST client.
 *
 * Deliberately dependency-free so this module can be dropped into any project
 * without adding `@upstash/redis`. Uses the standard Upstash REST command
 * format: POST the command as a JSON array to the base URL.
 */

export class UpstashError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UpstashError';
  }
}

function credentials(): { url: string; token: string } {
  const url = process.env.KV_REST_API_URL;
  const token = process.env.KV_REST_API_TOKEN;

  if (!url || !token) {
    throw new UpstashError(
      'KV_REST_API_URL and KV_REST_API_TOKEN must be set to use the 17hats session cache.',
    );
  }

  return { url: url.replace(/\/+$/, ''), token };
}

async function command<T>(args: (string | number)[]): Promise<T> {
  const { url, token } = credentials();

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new UpstashError(`Upstash request failed: ${res.status} ${res.statusText}`);
  }

  const body = (await res.json()) as { result?: T; error?: string };

  if (body.error) {
    throw new UpstashError(`Upstash command failed: ${body.error}`);
  }

  return body.result as T;
}

export async function get(key: string): Promise<string | null> {
  return command<string | null>(['GET', key]);
}

/** SET with an expiry, in seconds. */
export async function setEx(key: string, value: string, ttlSeconds: number): Promise<void> {
  await command(['SET', key, value, 'EX', ttlSeconds]);
}

/**
 * SET ... NX EX — returns true when the key was created by this call.
 * Used as a short-lived distributed lock so concurrent serverless invocations
 * don't all hammer the 17hats login endpoint at once.
 */
export async function setNxEx(key: string, value: string, ttlSeconds: number): Promise<boolean> {
  const result = await command<string | null>(['SET', key, value, 'NX', 'EX', ttlSeconds]);
  return result === 'OK';
}

export async function del(key: string): Promise<void> {
  await command(['DEL', key]);
}
