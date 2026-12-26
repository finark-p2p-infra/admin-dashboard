import type { LogoutResult } from './logout';

export type SessionCheck =
  | { state: 'signed-out' | 'unavailable' }
  | { state: 'verified'; expiresAt: number; roles: readonly string[] };

export type AccountState = SessionCheck | { state: 'checking' | 'signing-out' | 'logout-waiting' | 'login-changed' | LogoutResult };

/** Narrow a JSON object without trusting an array or a primitive as a session. */
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Parse the Gateway's UTC instants. Invalid calendar dates must also fail the deadline checks. */
function instant(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z$/.test(value)) return NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19) ? time : NaN;
}

/** Match the Gateway's sorted, unique role codes without inferring permissions from them. */
function roleLabels(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((role, index) =>
    typeof role === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(role)
      && (index === 0 || value[index - 1] < role));
}

/** Only expose labels and the earlier deadline. Keep login and view identifiers out of the UI. */
function verifiedAccount(body: unknown): SessionCheck | undefined {
  if (!record(body) || Object.keys(body).length !== 6
    || typeof body.adminId !== 'string' || !/^\S+$/.test(body.adminId)
    || typeof body.viewId !== 'string' || !/^\S+$/.test(body.viewId)
    || !roleLabels(body.roles)
    || !Array.isArray(body.permissions) || body.permissions.length !== 0
    || !record(body.session) || Object.keys(body.session).length !== 3) return;

  const start = instant(body.session.authenticatedAt);
  const checked = instant(body.asOf);
  const end = Math.min(instant(body.session.idleExpiresAt), instant(body.session.absoluteExpiresAt));
  const now = Date.now();
  if (start <= checked && checked <= now && now < end) {
    return { state: 'verified', roles: body.roles, expiresAt: end };
  }
}

/**
 * Check the current browser login once. The browser manages the same-origin cookie.
 * @param signal Cancel the read when navigation invalidates this page.
 * @returns Validated role labels and their display deadline or a safe refusal, never the raw response.
 */
export async function checkSession(signal: AbortSignal): Promise<SessionCheck> {
  const unavailable = { state: 'unavailable' } as const;
  try {
    const response = await fetch('/api/v1/session', {
      method: 'GET',
      headers: { Accept: 'application/json, application/problem+json', 'X-Dashboard-Request': '1' },
      credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    });
    const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
    if (response.status === 401 && type === 'application/problem+json'
      && response.headers.get('WWW-Authenticate') === 'Session realm="dashboard"') {
      const problem: unknown = await response.json();
      if (record(problem) && problem.status === 401 && problem.code === 'SESSION_REQUIRED') {
        return { state: 'signed-out' };
      }
    }
    if (response.status === 200 && type === 'application/json') {
      return verifiedAccount(await response.json()) ?? unavailable;
    }
  } catch {
    // Network failures, redirects, timeouts and malformed JSON cannot establish a login.
  }
  return unavailable;
}
