/** Only the Gateway's display projection and a per-session form value enter dashboard memory. */
export interface AdminSession {
  account: { id: string; email: string; accountType: 'ADMIN' };
  roles: string[];
  permissions: string[];
  csrf: string;
}

export type SessionResult =
  | { status: 'authenticated'; session: AdminSession }
  | { status: 'signed-out' | 'unavailable' };

const unavailable = { status: 'unavailable' } as const;
const subject = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

/** Narrow untrusted JSON without preserving arbitrary fields in session state. */
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Accept empty grants and require each role or permission to be an individual identifier. */
function identifiers(value: unknown, pattern: RegExp): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string' && pattern.test(item));
}

/** Read only a fresh same-origin session. Malformed or unavailable responses never retain a prior identity. */
export async function readSession(signal: AbortSignal): Promise<SessionResult> {
  try {
    const response = await fetch('/api/v1/session', {
      mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
      headers: { Accept: 'application/json' }, signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    if (response.status === 401) return { status: 'signed-out' };
    const csrf = response.headers.get('X-CSRF-TOKEN');
    if (response.status !== 200 || !csrf || !/^[A-Za-z0-9_+/=-]+$/.test(csrf)
        || response.headers.get('Content-Type')?.split(';')[0].trim() !== 'application/json') return unavailable;

    const body: unknown = await response.json();
    if (signal.aborted || !record(body) || body.authenticated !== true || !record(body.account)
        || !identifiers(body.roles, /^[A-Z][A-Z0-9_]*$/)
        || !identifiers(body.permissions, /^[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+$/)) return unavailable;
    const { id, email, accountType } = body.account;
    if (typeof id !== 'string' || !subject.test(id) || typeof email !== 'string'
        || !/^[^@\s]+@[^@\s]+$/.test(email) || accountType !== 'ADMIN') return unavailable;
    return {
      status: 'authenticated',
      session: {
        account: { id, email, accountType }, csrf,
        roles: [...new Set(body.roles)], permissions: [...new Set(body.permissions)],
      },
    };
  } catch {
    // Network errors, redirects, timeouts and invalid JSON have the same safe presentation.
    return unavailable;
  }
}

/** Submit a top-level form so the browser follows the Gateway's redirect or renders its pending page. */
export function submitLogout(csrf: string) {
  const form = document.createElement('form');
  form.action = '/logout';
  form.method = 'post';
  const input = document.createElement('input');
  input.type = 'hidden';
  input.name = '_csrf';
  input.value = csrf;
  form.append(input);
  document.body.append(form);
  try {
    form.submit();
  } finally {
    form.remove();
  }
}
