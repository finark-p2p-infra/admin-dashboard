import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { build } from 'vite';
import { loadApi } from './load-api.mjs';

const { checkSession } = await loadApi('account/api/session');
const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; });

/** Supply a current synthetic result with distinct idle and absolute deadlines. */
function active() {
  const now = Date.now();
  return {
    adminId: 'example', viewId: 'example-view', roles: ['AUDITOR'], permissions: [],
    asOf: new Date(now).toISOString(),
    session: {
      authenticatedAt: new Date(now - 1000).toISOString(),
      idleExpiresAt: new Date(now + 60_000).toISOString(),
      absoluteExpiresAt: new Date(now + 120_000).toISOString(),
    },
  };
}

test('only the same-origin session read can open the account entry', async () => {
  const session = active();
  const calls = [];
  globalThis.fetch = async (path, init) => {
    calls.push([path, init]);
    return Response.json(session);
  };
  const result = await checkSession(new AbortController().signal);
  assert.deepEqual(result, {
    state: 'verified', roles: session.roles, expiresAt: Date.parse(session.session.idleExpiresAt),
  });
  assert.equal(calls.length, 1);
  const [[path, { signal, ...options }]] = calls;
  assert.ok(signal instanceof AbortSignal);
  assert.equal(path, '/api/v1/session');
  assert.deepEqual(options, {
    method: 'GET', mode: 'same-origin', redirect: 'error', credentials: 'same-origin', cache: 'no-store',
    headers: { Accept: 'application/json, application/problem+json', 'X-Dashboard-Request': '1' },
  });
});

test('only confirmed session loss offers sign-in', async () => {
  const headers = { 'Content-Type': 'application/problem+json', 'WWW-Authenticate': 'Session realm="dashboard"' };
  const problem = { code: 'SESSION_REQUIRED', status: 401 };
  globalThis.fetch = async () => Response.json(problem, { status: 401, headers });
  assert.equal((await checkSession(new AbortController().signal)).state, 'signed-out');
  for (const reply of [
    async () => Response.json(problem, { status: 401 }),
    async () => Response.json({ ...problem, code: 'UNKNOWN' }, { status: 401, headers }),
    async () => Response.json(active(), { status: 503 }),
    async () => new Response('invalid', { headers: { 'Content-Type': 'application/json' } }),
    async () => new Response(JSON.stringify(active()), { headers: { 'Content-Type': 'text/html' } }),
    async () => { throw new Error('offline'); },
  ]) {
    globalThis.fetch = reply;
    assert.deepEqual(await checkSession(new AbortController().signal), { state: 'unavailable' });
  }
});

/** Explicit and lifecycle retries share the same refusal across new cancellation signals. */
test('a positive Retry-After blocks session reads until equality and never replays automatically', async t => {
  let now = Date.now() - 100_000;
  t.mock.method(Date, 'now', () => now);
  const signal = new AbortController().signal;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return calls === 1 ? Response.json(active(), { status: 429, headers: { 'Retry-After': '30' } })
      : Response.json(active());
  };
  const refused = { state: 'throttled', retryAt: now + 30_000 };
  assert.deepEqual(await checkSession(signal), refused);
  assert.deepEqual(await checkSession(signal), refused);
  now += 29_000;
  assert.deepEqual(await checkSession(new AbortController().signal), refused);
  now += 1_000;
  assert.equal(calls, 1);
  assert.equal((await checkSession(signal)).state, 'verified');
  assert.equal(calls, 2);
});

/** Malformed delay values cannot grant roles or install a timer from an untrusted response. */
test('a malformed Retry-After remains unavailable', async () => {
  for (const delay of ['', '0', '-1', '1.5', '1e3', '1, 30', '99999999999999999']) {
    globalThis.fetch = async () => Response.json(active(), { status: 429, headers: { 'Retry-After': delay } });
    assert.deepEqual(await checkSession(new AbortController().signal), { state: 'unavailable' });
  }
});

test('incomplete, expired or unexpected projections never show an account', async () => {
  const valid = active();
  for (const data of [
    null, {}, { ...valid, viewId: '' }, { ...valid, adminId: null }, { ...valid, roles: ['invalid'] },
    { ...valid, permissions: ['unexpected'] }, { ...valid, session: null }, { ...valid, extra: true },
    { ...valid, asOf: 'invalid' }, { ...valid, session: { ...valid.session, idleExpiresAt: valid.asOf } },
    { ...valid, session: { ...valid.session, absoluteExpiresAt: valid.asOf } },
  ]) {
    globalThis.fetch = async () => Response.json(data);
    assert.deepEqual(await checkSession(new AbortController().signal), { state: 'unavailable' });
  }
});

test('every field is required, including permissions when no business routes are enabled', async () => {
  for (const section of ['account', 'session']) {
    const account = active();
    const fields = section === 'account' ? account : account.session;
    for (const key of Object.keys(fields)) {
      const partial = structuredClone(account);
      delete (section === 'account' ? partial : partial.session)[key];
      globalThis.fetch = async () => Response.json(partial);
      assert.deepEqual(await checkSession(new AbortController().signal), { state: 'unavailable' });
    }
  }
});

test('role labels must be canonical and unique, and empty assignments are valid', async () => {
  for (const roles of [null, 'ADMIN', [false], [''], ['A'.repeat(65)], ['ADMIN', 'ADMIN'], ['B', 'A']]) {
    globalThis.fetch = async () => Response.json({ ...active(), roles });
    assert.equal((await checkSession(new AbortController().signal)).state, 'unavailable');
  }
  const account = active();
  // A shorter absolute lifetime still wins. Changing the view never restarts the clock.
  account.session.absoluteExpiresAt = new Date(Date.now() + 30_000).toISOString();
  for (const roles of [['AUDITOR', 'FINANCE_ADMIN'], ['AUDITOR'], [], ['SUPER_ADMIN']]) {
    globalThis.fetch = async () => Response.json({ ...account, viewId: 'revision-' + roles.join('-'), roles });
    assert.deepEqual(await checkSession(new AbortController().signal), {
      state: 'verified', roles, expiresAt: Date.parse(account.session.absoluteExpiresAt),
    });
  }
});

test('verified entry reuses the admin layout without importing business routes, APIs or caches', async () => {
  const seen = new Set();
  await build({
    configFile: 'vite.account.config.ts', logLevel: 'silent', build: { write: false, minify: false },
    plugins: [{
      name: 'inspect-account-graph',
      /** Inspect resolved imports before tree shaking, including lazy imports. */
      moduleParsed({ id }) { seen.add(id); },
    }],
  });
  assert.ok([...seen].some(id => id.endsWith('/account/main.tsx')));
  assert.ok([...seen].some(id => id.endsWith('/src/layouts/AdminLayout.tsx')));
  assert.ok([...seen].some(id => id.endsWith('/src/features/account/VerifiedDashboard.tsx')));
  for (const id of seen) {
    assert.doesNotMatch(id, /\/src\/(?:main\.tsx|app\/|layouts\/(?!AdminLayout\.tsx$)|features\/(?!account\/)|shared\/(?:api\/|http\/|fullAmount\.ts))/);
    assert.doesNotMatch(id, /\/node_modules\/(?:@tanstack\/|react-router)/);
  }
});
