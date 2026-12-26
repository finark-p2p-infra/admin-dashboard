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
  assert.deepEqual(result, { state: 'verified', expiresAt: Date.parse(session.session.idleExpiresAt) });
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

test('the account build never loads the business app, other features, query client or router', async () => {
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
  for (const id of seen) {
    assert.doesNotMatch(id, /\/src\/(?:main\.tsx|app\/|layouts\/|features\/(?!account\/)|shared\/(?:api|http)\/)/);
    assert.doesNotMatch(id, /\/node_modules\/(?:@tanstack\/|react-router)/);
  }
});
