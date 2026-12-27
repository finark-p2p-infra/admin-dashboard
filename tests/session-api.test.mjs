import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadApi } from './load-api.mjs';

const { readSession } = await loadApi('session/sessionApi');
const account = { id: '00000000-0000-4000-8000-000000000001', email: 'finance@finark.test', accountType: 'ADMIN' };
const finance = { authenticated: true, account, roles: ['FINANCE_ADMIN', 'AUDITOR'], permissions: ['fee.history.read'] };

/** Provide a synthetic response and assert the browser never sends a bearer or follows an API redirect. */
function session(t, result, signal = new AbortController().signal) {
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    assert.equal(path, '/api/v1/session');
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.mode, 'same-origin');
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    assert.deepEqual(init.headers, { Accept: 'application/json' });
    return result;
  });
  return readSession(signal);
}

/** Return a JSON session response with the Gateway's separate CSRF header. */
function ok(body) {
  return Response.json(body, { headers: { 'X-CSRF-TOKEN': 'synthetic-test' } });
}

test('retains combined grants once and projects only the expected account fields', async t => {
  const input = { ...finance, roles: [...finance.roles, 'AUDITOR'], permissions: [...finance.permissions, 'fee.history.read'],
    account: { ...account, extra: 'ignored' }, extra: 'ignored' };
  assert.deepEqual(await session(t, ok(input)), {
    status: 'authenticated', session: { account, roles: finance.roles, permissions: finance.permissions, csrf: 'synthetic-test' },
  });
});

for (const roles of [[], ['SUPER_ADMIN'], ['SUPPORT_ADMIN']]) {
  test('no business grant is inferred from ' + (roles[0] || 'an empty role list'), async t => {
    assert.deepEqual(await session(t, ok({ ...finance, roles, permissions: [] })), {
      status: 'authenticated', session: { account, roles, permissions: [], csrf: 'synthetic-test' },
    });
  });
}

test('a missing or expired session prompts sign-in even with a stale response body', async t => {
  assert.deepEqual(await session(t, Response.json(finance, { status: 401 })), { status: 'signed-out' });
});

for (const [name, response] of [
  ['outage', Response.json(finance, { status: 503 })],
  ['denial', new Response(null, { status: 403 })],
  ['missing CSRF', Response.json(finance)],
  ['non-JSON response', new Response('<html>sign in</html>')],
  ['broken response', new Response('{', { headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': 'test' } })],
  ['signed-out body', ok({ ...finance, authenticated: false })],
  ['foreign caller', ok({ ...finance, account: { ...account, accountType: 'CUSTOMER' } })],
  ['invalid subject', ok({ ...finance, account: { ...account, id: 'unknown' } })],
  ['invalid address', ok({ ...finance, account: { ...account, email: '' } })],
  ['malformed role', ok({ ...finance, roles: ['ADMIN', 2] })],
  ['wildcard permission', ok({ ...finance, permissions: ['*'] })],
  ['missing permissions', ok({ ...finance, permissions: undefined })],
]) {
  test(name + ' cannot populate any part of the account view', async t => {
    assert.deepEqual(await session(t, response), { status: 'unavailable' });
  });
}

test('a late success after cancellation is discarded even if the transport ignores abort', async t => {
  const controller = new AbortController();
  const pending = session(t, ok(finance), controller.signal);
  controller.abort();
  assert.deepEqual(await pending, { status: 'unavailable' });
});

test('a network failure never exposes exception details', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('internal details'); });
  assert.deepEqual(await readSession(new AbortController().signal), { status: 'unavailable' });
});
