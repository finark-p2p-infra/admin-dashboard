import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { loadConfigFromFile } from 'vite';

const path = fileURLToPath(new URL('../vite.config.ts', import.meta.url));
const adminId = '00000000-0000-4000-8000-000000000008';
process.env.ADMIN_USER_ID = adminId;
process.env.OFFER_API_URL = 'http://127.0.0.1:48083';
process.env.MATCHING_API_URL = 'http://127.0.0.1:48084';
const loaded = await loadConfigFromFile({ command: 'serve', mode: 'test' }, path);
const plugin = loaded.config.plugins.flat().find((item) => item?.name === 'local-api-routes');
let middleware;
plugin.configureServer({ middlewares: { use(fn) { middleware = fn; } } });
const id = '00000000-0000-4000-8000-000000000001';
const recoveryId = '00000000-0000-4000-8000-000000000005';
const offerPath = `/api/v1/offers/${id}`;

/** Run the real route guard without binding a port, capturing forwarded and returned headers. */
function guard(method, url, headers, remoteAddress = '127.0.0.1') {
  const state = { next: false, status: undefined, body: '', headers, responseHeaders: {} };
  const response = Object.assign(new EventEmitter(), {
    setHeader(name, value) { state.responseHeaders[name.toLowerCase()] = value; },
    end(body) {
      state.body = body;
      this.emit('finish');
    },
  });
  Object.defineProperty(response, 'statusCode', {
    get() { return state.status; },
    set(code) { state.status = code; },
  });
  middleware({ method, url, headers, socket: { remoteAddress } }, response, () => { state.next = true; });
  return state;
}

test('offer match history forwards only a bodyless same-origin local GET and strips browser credentials', () => {
  const root = '/internal/admin/exchanges/offers';
  const path = `${root}/${id}/matches`;
  const capacity = `${root}/${id}/capacity`;
  const host = '127.0.0.1:5173';
  const result = guard('GET', `${path}?page=0&size=20`, { host, origin: `http://${host}`, 'sec-fetch-site': 'same-origin',
    authorization: 'Bearer browser-provided', cookie: 'unrelated=yes', 'x-admin-user-id': id,
    'x-user-id': id, 'x-forwarded-for': '127.0.0.1', 'content-length': '0' });
  assert.equal(result.next, true);
  assert.deepEqual(result.headers, { host, accept: 'application/json' });
  for (const method of ['POST', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
    assert.equal(guard(method, path, { host }).status, 404, method);
  }
  assert.deepEqual(guard('GET', capacity, { host, cookie: 'not-forwarded' }).headers, { host, accept: 'application/json' });
  assert.equal(guard('GET', capacity, { host, origin: 'https://outside.example' }).status, 403);
  assert.equal(guard('POST', capacity, { host }).status, 404);
  for (const invalid of [`${root}/invalid/matches`, `${root}/${id}`, `${path}/extra`, `${capacity}/extra`]) {
    assert.equal(guard('GET', invalid, { host }).status, 404, invalid);
  }
  for (const headers of [{ host: 'dashboard.example' }, { host, origin: 'https://outside.example' },
    { host, 'sec-fetch-site': 'cross-site' }]) {
    assert.equal(guard('GET', path, headers).status, 403);
  }
  assert.equal(guard('GET', path, { host, 'x-forwarded-for': '127.0.0.1' }, '192.0.2.5').status, 403);
  for (const headers of [{ 'content-length': '12' }, { 'transfer-encoding': 'chunked' }]) {
    const rejected = guard('GET', path, { host, ...headers });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.responseHeaders.connection, 'close');
  }
});

test('case review proxies only the original GET routes with its configured admin ID', () => {
  const root = '/internal/matching/operations/exchange-cases';
  const host = '127.0.0.1:5173';
  for (const url of [`${root}?page=0&size=25`, `${root}/${id}?auditPage=0`]) {
    const result = guard('GET', url, { host, origin: `http://${host}`, 'sec-fetch-site': 'same-origin',
      authorization: 'Bearer browser-provided', 'x-admin-user-id': id, 'x-user-id': id, 'x-user-role': 'ADMIN', cookie: 'unrelated=yes',
      'x-forwarded-for': '127.0.0.1', 'idempotency-key': 'browser-generated' });
    assert.equal(result.next, true);
    const reference = result.responseHeaders['x-correlation-id'];
    assert.match(reference, /^[0-9a-f-]{36}$/);
    assert.deepEqual(result.headers, { host, accept: 'application/json', 'x-admin-user-id': adminId, 'x-correlation-id': reference });
  }
  for (const url of [root, `${root}/${id}`, `${root}/${id}/investigations`,
    `/internal/admin/exchanges/${id}/resume`, `/internal/matching/recovery/batches/${id}/legs/${id}/recovery/extra`]) {
    assert.equal(guard('POST', url, { host, origin: `http://${host}` }).status, 404);
  }
  assert.equal(guard('GET', `${root}/${'-'.repeat(36)}`, { host }).status, 404);
});

test('case review rejects non-loopback, foreign origins and cross-site browser reads', () => {
  const path = '/internal/matching/operations/exchange-cases';
  const host = 'localhost:5173';
  for (const headers of [
    { host: 'dashboard.example' }, { host, origin: 'https://outside.example' },
    { host, origin: 'http://localhost:4173' }, { host, 'sec-fetch-site': 'same-site' }, { host, 'sec-fetch-site': 'cross-site' },
  ]) {
    const rejected = guard('GET', path, headers);
    assert.equal(rejected.status, 403);
    assert.equal(rejected.headers['x-admin-user-id'], undefined);
  }
  assert.equal(guard('GET', path, { host, 'x-forwarded-for': '127.0.0.1' }, '192.0.2.5').status, 403);
});

test('case reads reject request body framing before attaching the admin ID', () => {
  const path = '/internal/matching/operations/exchange-cases';
  const host = '127.0.0.1:5173';
  for (const headers of [{ 'content-length': '12' }, { 'transfer-encoding': 'chunked' }]) {
    const rejected = guard('GET', path, { host, ...headers });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.next, false);
    assert.equal(rejected.headers['x-admin-user-id'], undefined);
  }
  assert.equal(guard('GET', path, { host, 'content-length': '0' }).next, true);
});

test('case commands only allow exact, same-origin operator writes without a body or caller credentials', () => {
  const root = `/internal/matching/operations/exchange-cases/${id}`;
  const host = '127.0.0.1:5173';
  const origin = `http://${host}`;
  const paths = ['review-interrupted-dispatch', 'reservation-recovery', 'claim-recovery',
    'release-recovery', 'stop-before-dispatch', 'reconcile-settlement'].map(command => `${root}/${command}`);
  paths.push(`/internal/matching/recovery/batches/${recoveryId}/legs/${id}/recovery`);
  for (const path of paths) {
    const result = guard('POST', path, { host, origin, 'x-admin-user-id': id, 'x-user-id': id, cookie: 'untrusted' });
    assert.equal(result.next, true);
    assert.deepEqual(result.headers, { host, accept: 'application/json', 'x-admin-user-id': adminId,
      'x-correlation-id': result.responseHeaders['x-correlation-id'] });
    assert.equal(guard('POST', path, { host }).status, 403);
    assert.equal(guard('POST', path, { host, origin, 'content-length': '1' }).status, 400);
    assert.equal(guard('GET', path, { host }).status, 404);
    assert.equal(guard('POST', path + '?extra=1', { host, origin }).status, 404);
  }
  for (const path of [`${root}/resolve-or-fence`, `${root}/investigations`,
    `/internal/transactions/${id}/settlement-evidence/resolve-or-fence`, `/internal/wallets/release`]) {
    assert.equal(guard('POST', path, { host, origin }).status, 404);
  }
});

test('reservation recovery forwards only the exact same-origin bodyless POST with the configured identity', (t) => {
  const warning = t.mock.method(console, 'warn', () => {});
  const root = '/internal/matching/operations/exchange-cases';
  const path = `${root}/${id}/reservation-recovery`;
  const host = '127.0.0.1:5173';
  const origin = `http://${host}`;
  const reference = '00000000-0000-4000-8000-000000000007';
  const result = guard('POST', path, { host, origin, 'sec-fetch-site': 'same-origin', 'content-length': '0',
    'x-admin-user-id': id, 'x-user-id': id, 'x-correlation-id': reference,
    authorization: 'Bearer browser-provided', 'x-forwarded-for': '127.0.0.1', cookie: 'unrelated=yes' });
  assert.equal(result.next, true);
  assert.equal(result.responseHeaders['x-correlation-id'], reference);
  assert.deepEqual(result.headers, { host, accept: 'application/json', 'x-admin-user-id': adminId, 'x-correlation-id': reference });
  for (const [method, route] of [['GET', path], ['POST', `${path}?id=unexpected`], ['POST', `${path}/extra`],
    ['POST', `${root}/invalid/reservation-recovery`], ['POST', `${root}/${id}/investigations`]]) {
    assert.equal(guard(method, route, { host, origin }).status, 404);
  }
  for (const headers of [{ host }, { host, origin: 'https://outside.example' }, { host, origin, 'sec-fetch-site': 'cross-site' }]) {
    assert.equal(guard('POST', path, headers).status, 403);
  }
  assert.equal(guard('POST', path, { host, origin }, '192.0.2.5').status, 403);
  for (const headers of [{ 'content-length': '12' }, { 'transfer-encoding': 'chunked' }]) {
    const rejected = guard('POST', path, { host, origin, ...headers, 'x-correlation-id': 'invalid reference' });
    assert.equal(rejected.status, 400);
    assert.equal(rejected.responseHeaders.connection, 'close');
    assert.match(rejected.responseHeaders['x-correlation-id'], /^[0-9a-f-]{36}$/);
    assert.equal(warning.mock.calls.at(-1).arguments[1].correlationId, rejected.responseHeaders['x-correlation-id']);
  }
});

test('Offer recovery forwards the configured operator on only the four supported requests', () => {
  const host = '127.0.0.1:5173';
  const key = '00000000-0000-4000-8000-000000000006';
  const reference = '00000000-0000-4000-8000-000000000009';
  for (const [method, path, startsRecovery] of [
    ['GET', `${offerPath}/inactive-funds`, false],
    ['GET', `${offerPath}/recoveries/${recoveryId}`, false],
    ['POST', `${offerPath}/recoveries`, true],
    ['POST', `${offerPath}/recoveries/${recoveryId}/resume`, false],
  ]) {
    const result = guard(method, path, { host, origin: `http://${host}`, 'sec-fetch-site': 'same-origin',
      'content-length': '0', 'x-admin-user-id': id, 'x-admin-id': id, 'x-user-id': id, 'x-user-role': 'ADMIN',
      authorization: 'Bearer browser-provided', cookie: 'unrelated=yes', 'idempotency-key': key, 'x-correlation-id': reference });
    assert.equal(result.next, true, path);
    assert.deepEqual(result.headers, { host, accept: 'application/json',
      'x-admin-user-id': adminId, 'x-correlation-id': reference,
      ...(startsRecovery ? { 'idempotency-key': key } : {}) });
    assert.equal(guard(method === 'GET' ? 'POST' : 'GET', path, { host, origin: `http://${host}` }).status, 404);
  }
  assert.equal(guard('GET', '/api/v1/offers/inactive', { host }).status, 404);
  assert.equal(guard('GET', `${offerPath}/recoveries/invalid`, { host }).status, 404);
});

test('Offer proxy rejections return and log the same safe correlation reference', (t) => {
  const warning = t.mock.method(console, 'warn', () => {});
  const rejected = guard('POST', `${offerPath}/recoveries`, {
    host: '127.0.0.1:5173', 'x-correlation-id': 'invalid reference',
  });
  assert.equal(rejected.status, 403);
  const reference = rejected.responseHeaders['x-correlation-id'];
  assert.match(reference, /^[0-9a-f-]{36}$/);
  assert.equal(warning.mock.calls[0].arguments[1].correlationId, reference);
});

test('Offer recovery requires loopback, same-origin writes, and bodyless requests', () => {
  const host = 'localhost:5173';
  const read = `${offerPath}/inactive-funds`;
  const start = `${offerPath}/recoveries`;
  assert.equal(guard('GET', read, { host }).next, true);
  assert.equal(guard('GET', read, { host, 'sec-fetch-site': 'cross-site' }).status, 403);
  assert.equal(guard('GET', read, { host, 'x-forwarded-for': '127.0.0.1' }, '192.0.2.5').status, 403);
  assert.equal(guard('POST', start, { host }).status, 403);
  assert.equal(guard('POST', start, { host, origin: 'https://outside.example' }).status, 403);
  for (const [method, path] of [['GET', read], ['POST', start]]) {
    for (const framing of [{ 'content-length': '2' }, { 'transfer-encoding': 'chunked' }]) {
      const rejected = guard(method, path, { host, origin: `http://${host}`, ...framing });
      assert.equal(rejected.status, 400);
      assert.equal(rejected.next, false);
      assert.equal(rejected.headers['x-admin-user-id'], undefined);
    }
  }
});

test('deposit and transfer actions require a local origin and use the same operator', () => {
  for (const [service, action, expectedHeader] of [
    ['deposits', 'approve', 'x-user-id'],
    ['deposits', 'wallet-credit/retry', 'x-user-id'],
    ['transfers', 'refund', 'x-admin-id'],
  ]) {
    const path = `/api/v1/admin/${service}/${id}/${action}`;
    assert.equal(guard('POST', path, {host: '127.0.0.1:5173', origin: 'https://attacker.example'}).status, 403);
    const allowed = guard('POST', path, {host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173', 'x-user-id': id, 'x-admin-id': id});
    assert.equal(allowed.next, true);
    assert.equal(allowed.headers[expectedHeader], adminId);
    if (service === 'deposits') assert.equal(allowed.headers['x-user-role'], 'ADMIN');
  }
});

test('the retired payout action never reaches Transfer or receives the proxy operator header', () => {
  const host = '127.0.0.1:5173';
  const routes = Object.keys(loaded.config.server.proxy);
  for (const suffix of ['/retry', '/retry?source=dashboard', '/retry/']) {
    const path = `/api/v1/admin/transfers/${id}${suffix}`;
    const result = guard('POST', path, { host, origin: `http://${host}` });
    assert.equal(result.status, 404);
    assert.equal(result.next, false);
    assert.equal(result.headers['x-admin-id'], undefined);
    assert.equal(routes.some(pattern => new RegExp(pattern).test(path)), false, path);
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
  for (const path of [`/internal/admin/transactions/${id}/participant-fees`, `/internal/wallets/users/${id}/ledger?affectedBalanceType=RESERVED&page=0`]) {
    assert.equal(guard('GET', path, {}).next, true);
    assert.equal(Object.keys(loaded.config.server.proxy).some(pattern => new RegExp(pattern).test(path)), true);
  }
});

test('payment history reads and status checks are exact bodyless loopback calls using the configured admin', () => {
  const host = '127.0.0.1:5173';
  const headers = { host, origin: 'http://' + host, 'x-correlation-id': id };
  for (const [method, suffix] of [['GET', 'history'], ['POST', 'check']]) {
    const path = `/api/v1/admin/deposits/${id}/payment/${suffix}`;
    const result = guard(method, path, { ...headers, 'x-user-id': id, 'x-admin-user-id': id, 'x-user-role': 'CUSTOMER',
      'x-service-name': 'spoofed', cookie: 'private', authorization: 'untrusted', 'idempotency-key': 'other' });
    assert.equal(result.next, true);
    assert.deepEqual(result.headers, { host, 'x-correlation-id': id, 'x-admin-user-id': adminId, 'x-user-role': 'ADMIN' });
    assert.equal(guard(method === 'GET' ? 'POST' : 'GET', path, { ...headers }).status, 404);
    assert.equal(guard(method, path + '?extra=1', { ...headers }).status, 404);
    assert.equal(guard(method, path, { ...headers, 'content-length': '1' }).status, 400);
    assert.equal(guard(method, path, { ...headers, origin: 'https://other.example' }).status, 403);
    assert.equal(guard(method, path, { ...headers }, '192.0.2.1').status, 403);
    assert.equal(Object.keys(loaded.config.server.proxy).some(pattern => new RegExp(pattern).test(path)), true);
  }
  assert.equal(guard('POST', `/api/v1/admin/deposits/${id}/payment/check`, { host }).status, 403);
});

test('only the exact same-origin deposit recovery POST reaches Deposit with configured identity and safe headers', () => {
  const path = '/api/v1/admin/deposits/' + id + '/wallet-credit/recover';
  const host = '127.0.0.1:5173';
  const headers = { host, origin: 'http://' + host, 'content-type': 'application/json', 'content-length': '246',
    'x-correlation-id': id };
  const result = guard('POST', path, { ...headers, 'x-user-id': id, 'x-user-role': 'CUSTOMER',
    'x-service-name': 'untrusted', cookie: 'private', authorization: 'untrusted', 'idempotency-key': 'other' });
  assert.equal(result.next, true);
  assert.deepEqual(result.headers, { host, 'content-length': '246', 'content-type': 'application/json',
    'x-correlation-id': id, 'x-user-role': 'ADMIN', 'x-user-id': adminId });
  assert.equal(result.responseHeaders['x-correlation-id'], id);
  assert.equal(guard('GET', path, headers).status, 404);
  assert.equal(guard('POST', path + '?extra=1', headers).status, 404);
  assert.equal(guard('POST', path, { ...headers, origin: 'https://other.example' }).status, 403);
  assert.equal(guard('POST', path, { ...headers }, '192.0.2.1').status, 403);
  assert.equal(guard('POST', path, { ...headers, 'content-type': 'text/plain' }).status, 415);
  assert.equal(guard('POST', '/internal/wallets/deposit-credits/' + id + '/recover', headers).status, 404);
  assert.equal(Object.keys(loaded.config.server.proxy).some(pattern => new RegExp(pattern).test(path)), true);
});

test('payout history and status use only the configured Transfer operator on precise bodyless routes', () => {
  const host = '127.0.0.1:5173';
  const headers = { host, origin: 'http://' + host, 'x-correlation-id': id };
  for (const [method, suffix] of [['GET', 'history'], ['POST', 'check']]) {
    const path = `/api/v1/admin/transfers/${id}/payout/${suffix}`;
    const allowed = guard(method, path, { ...headers, 'x-user-id': id, 'x-admin-id': id, 'x-admin-user-id': id,
      'x-user-role': 'ADMIN', 'x-service-name': 'spoofed', cookie: 'private', authorization: 'untrusted', 'idempotency-key': 'other' });
    assert.equal(allowed.next, true);
    assert.deepEqual(allowed.headers, { host, 'x-correlation-id': id, 'x-admin-user-id': adminId });
    assert.equal(guard(method === 'GET' ? 'POST' : 'GET', path, { ...headers }).status, 404);
    for (const extra of ['?extra=1', '/', '/retry']) assert.equal(guard(method, path + extra, { ...headers }).status, 404);
    for (const framing of [{ 'content-length': '1' }, { 'transfer-encoding': 'chunked' }]) {
      assert.equal(guard(method, path, { ...headers, ...framing }).status, 400);
    }
    assert.equal(guard(method, path, { ...headers, origin: 'https://other.example' }).status, 403);
    assert.equal(guard(method, path, { ...headers }, '192.0.2.1').status, 403);
  }
  assert.equal(guard('POST', `/api/v1/admin/transfers/${id}/payout/check`, { host }).status, 403);
});
