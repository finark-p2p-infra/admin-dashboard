import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadConfigFromFile } from 'vite';

const path = fileURLToPath(new URL('../vite.config.ts', import.meta.url));
process.env.DEPOSIT_ADMIN_USER_ID = '00000000-0000-4000-8000-000000000002';
process.env.TRANSFER_ADMIN_USER_ID = '00000000-0000-4000-8000-000000000003';
const loaded = await loadConfigFromFile({ command: 'serve', mode: 'test' }, path);
const plugin = loaded.config.plugins.flat().find((item) => item?.name === 'local-api-routes');
let middleware;
plugin.configureServer({ middlewares: { use(fn) { middleware = fn; } } });
const id = '00000000-0000-4000-8000-000000000001';

/** Run the real route guard without binding a network port or reaching Matching. */
function guard(method, url, headers) {
  const state = { next: false, status: undefined, body: '', headers };
  const response = {
    set statusCode(code) { state.status = code; },
    setHeader() {},
    end(body) { state.body = body; },
  };
  middleware({ method, url, headers }, response, () => { state.next = true; });
  return state;
}

test('exchange resume permits same-origin loopback and rejects cross-site or missing origins', () => {
  const path = `/internal/admin/exchanges/${id}/resume`;
  for (const host of ['127.0.0.1:5173', 'localhost:4173']) {
    assert.equal(guard('POST', path, { host, origin: `http://${host}` }).next, true);
    for (const origin of ['https://attacker.example', 'null', undefined, 'http://localhost:1234']) {
      const result = guard('POST', path, { host, origin });
      assert.equal(result.status, 403);
      assert.equal(result.next, false);
      assert.equal(JSON.parse(result.body).code, 'INVALID_ORIGIN');
    }
  }
  assert.equal(guard('POST', path, { host: 'attacker.example', origin: 'http://attacker.example' }).status, 403);
});

test('deposit and transfer actions require a local origin and use configured identities', () => {
  for (const [service, action, expectedHeader, expectedId] of [
    ['deposits', 'approve', 'x-user-id', process.env.DEPOSIT_ADMIN_USER_ID],
    ['deposits', 'wallet-credit/retry', 'x-user-id', process.env.DEPOSIT_ADMIN_USER_ID],
    ['transfers', 'refund', 'x-admin-id', process.env.TRANSFER_ADMIN_USER_ID],
    ['transfers', 'retry', 'x-admin-id', process.env.TRANSFER_ADMIN_USER_ID],
  ]) {
    const path = `/api/v1/admin/${service}/${id}/${action}`;
    assert.equal(guard('POST', path, {host: '127.0.0.1:5173', origin: 'https://attacker.example'}).status, 403);
    const allowed = guard('POST', path, {host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173', 'x-user-id': id, 'x-admin-id': id});
    assert.equal(allowed.next, true);
    assert.equal(allowed.headers[expectedHeader], expectedId);
    if (service === 'deposits') assert.equal(allowed.headers['x-user-role'], 'ADMIN');
  }
});

test('read routes and the route allowlist retain their existing behavior', () => {
  assert.equal(guard('GET', '/internal/admin/exchanges?page=0', {}).next, true);
  assert.equal(guard('GET', `/internal/admin/exchanges/${id}`, {}).next, true);
  assert.equal(guard('POST', '/internal/admin/exchanges', {}).status, 404);
});

test('deposit and transfer proxy routes include search, detail and approved actions', () => {
  const routes = Object.keys(loaded.config.server.proxy).filter(key => key.includes('/admin/deposits') || key.includes('/admin/transfers'));
  for (const path of [
    '/api/v1/admin/deposits?status=PENDING&page=0', `/api/v1/admin/deposits/${id}`,
    `/api/v1/admin/deposits/${id}/wallet-credit/retry`, '/api/v1/admin/transfers?page=0',
    `/api/v1/admin/transfers/${id}`, `/api/v1/admin/transfers/${id}/refund`,
  ]) assert.equal(routes.some(pattern => new RegExp(pattern).test(path)), true, path);
});

test('deposit creation requires a same-origin request and selected user identity', () => {
  const path = '/api/v1/deposits';
  assert.equal(guard('POST', path, {host: '127.0.0.1:5173', origin: 'https://attacker.example', 'x-user-id': id}).status, 403);
  assert.equal(guard('POST', path, {host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173'}).status, 400);
  assert.equal(guard('POST', path, {host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173', 'x-user-id': id}).next, true);
  assert.equal(Object.keys(loaded.config.server.proxy).some(pattern => new RegExp(pattern).test(path)), true);
});

test('profile update requires local origin and new read endpoints are proxied', () => {
  assert.equal(guard('PATCH', '/api/v1/users/me', {host:'127.0.0.1:5173', origin:'https://attacker.example'}).status, 403);
  assert.equal(guard('PATCH', '/api/v1/users/me', {host:'127.0.0.1:5173', origin:'http://127.0.0.1:5173', 'x-user-id':id}).next, true);
  for (const path of [`/internal/admin/transactions/${id}/participant-fees`, `/internal/wallets/users/${id}/ledger?page=0`]) {
    assert.equal(guard('GET', path, {}).next, true);
    assert.equal(Object.keys(loaded.config.server.proxy).some(pattern => new RegExp(pattern).test(path)), true);
  }
});
