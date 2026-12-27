import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfigFromFile } from 'vite';

const configPath = fileURLToPath(new URL('../vite.config.ts', import.meta.url));
const routes = [
  ['USER_API_URL', '/api/v1/admin/users', 'http://127.0.0.1:8081'],
  ['WALLET_API_URL', '/internal/wallets/currencies', 'http://127.0.0.1:8080'],
  ['FEE_API_URL', '/api/v1/admin/fees/configs', 'http://127.0.0.1:8085'],
  ['OFFER_API_URL', '/api/v1/admin/offers', 'http://127.0.0.1:8083'],
  ['MATCHING_API_URL', '/internal/admin/exchanges', 'http://127.0.0.1:8084'],
  ['SETTLEMENT_API_URL', '/internal/admin/transactions', 'http://127.0.0.1:8086'],
  ['DEPOSIT_API_URL', '/api/v1/admin/deposits', 'http://127.0.0.1:8082'],
  ['TRANSFER_API_URL', '/api/v1/admin/transfers', 'http://127.0.0.1:8087'],
];
const casePath = '/internal/matching/operations/exchange-cases';
const envKeys = [...routes.map(([key]) => key), 'ADMIN_USER_ID'];
const performanceUrls = Object.fromEntries(routes.map(([key, , origin]) => [key, origin.replace(':808', ':1908')]));

/**
 * Load the real Vite config with isolated environment files and process overrides.
 * @param {string} mode Vite mode, such as development or production
 * @param {Record<string, string>} variables environment variables for this load
 * @param {Record<string, string>} files environment file names and contents
 * @param {(config: any) => void | Promise<void>} check assertions against the loaded config
 * @param {object} options alternative Vite command or preview flag for production boundary checks
 */
async function withConfig(mode, variables, files, check, options = {}) {
  const previousCwd = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), 'dashboard-proxy-config-'));
  const previous = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  try {
    for (const key of envKeys) delete process.env[key];
    Object.assign(process.env, variables);
    for (const [name, contents] of Object.entries(files)) writeFileSync(join(dir, name), contents);
    process.chdir(dir);
    const loaded = await loadConfigFromFile({ command: 'serve', mode, ...options }, configPath, dir, 'silent');
    assert.ok(loaded, 'Vite config should load');
    await check(loaded.config);
  } finally {
    process.chdir(previousCwd);
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Find the configured target for a concrete allowlisted proxy route.
 * @param {Record<string, unknown>} proxy configured proxy routes
 * @param {string} path request path to match
 * @returns {unknown} configured proxy target
 */
function target(proxy, path) {
  const entry = Object.entries(proxy).find(([pattern]) => new RegExp(pattern).test(path));
  assert.ok(entry, `No proxy route matches ${path}`);
  return entry[1];
}

/** Read the destination from a preview shorthand or the development proxy's explicit options. */
function destination(proxy, path) {
  const entry = target(proxy, path);
  return entry.target ?? entry;
}

test('the dashboard keeps Wallet reports and owner ledger reads separate from private posting evidence', async () => {
  const id = 'a0000000-0000-4000-8000-000000000001';
  await withConfig('development', { ADMIN_USER_ID: id }, {}, ({ server }) => {
    const ledger = `/internal/wallets/users/${id}/ledger`;
    for (const path of ['/api/v1/admin/wallets/revenue', ledger]) {
      assert.equal(destination(server.proxy, path), 'http://127.0.0.1:8080');
    }
    for (const path of [`${ledger}/${id}/evidence`, '/internal/wallets/settlements/evidence',
      `/internal/transactions/${id}/settlement-evidence`]) {
      assert.equal(Object.keys(server.proxy).some(rule => new RegExp(rule).test(path)), false, path);
    }
  });
});

test('dev and preview use the existing eight service defaults', async () => {
  for (const mode of ['development', 'production']) {
    await withConfig(mode, {}, {}, (config) => {
      for (const server of [config.server, config.preview]) {
        assert.equal(server.host, '127.0.0.1');
        for (const [, path, expected] of routes) assert.equal(destination(server.proxy, path), expected, path);
      }
    });
  }
});

test('dev and preview use the configured environment override for every service', async () => {
  const overrides = Object.fromEntries(routes.map(([key], index) => [key, `http://127.0.0.1:${9100 + index}`]));
  for (const mode of ['development', 'production']) {
    await withConfig(mode, overrides, {}, (config) => {
      for (const server of [config.server, config.preview]) {
        for (const [key, path] of routes) assert.equal(destination(server.proxy, path), overrides[key], path);
      }
    });
  }
});

test('Vite env precedence and empty override fallback remain unchanged', async () => {
  const files = {
    '.env': 'USER_API_URL=http://127.0.0.1:9201\nWALLET_API_URL=http://127.0.0.1:9202\n',
    '.env.local': 'USER_API_URL=http://127.0.0.1:9203\n',
    '.env.development': 'USER_API_URL=http://127.0.0.1:9204\n',
    '.env.development.local': 'USER_API_URL=http://127.0.0.1:9205\n',
  };
  await withConfig('development', {}, files, (config) => {
    assert.equal(destination(config.server.proxy, '/api/v1/admin/users'), 'http://127.0.0.1:9205');
    assert.equal(destination(config.server.proxy, '/internal/wallets/currencies'), 'http://127.0.0.1:9202');
  });
  await withConfig('development', { USER_API_URL: 'http://127.0.0.1:9206' }, files, (config) => {
    assert.equal(destination(config.server.proxy, '/api/v1/admin/users'), 'http://127.0.0.1:9206');
  });
  await withConfig('development', { USER_API_URL: '' }, files, (config) => {
    assert.equal(destination(config.server.proxy, '/api/v1/admin/users'), 'http://127.0.0.1:8081');
  });
  await withConfig('development', {}, { ...files, '.env.development.local': 'USER_API_URL=\n' }, (config) => {
    assert.equal(destination(config.server.proxy, '/api/v1/admin/users'), 'http://127.0.0.1:8081');
  });
});

/** Run a Vite guard with browser identity headers and return the forwarded headers or refusal status. */
function checkRoute(config, hook, method, url, overrides = {}, remoteAddress = '127.0.0.1') {
  const plugin = config.plugins.flat().find(item => item?.name === 'local-api-routes');
  let guard;
  plugin[hook]({ middlewares: { use(fn) { guard = fn; } } });
  const headers = { host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173', 'content-type': 'application/json',
    'x-admin-user-id': 'untrusted', 'x-service-name': 'untrusted', authorization: 'untrusted', cookie: 'untrusted', ...overrides };
  const response = Object.assign(new EventEmitter(), { setHeader() {}, end() {} });
  let forwarded;
  guard({ method, url, headers, socket: { remoteAddress } }, response, () => { forwarded = headers; });
  return forwarded ?? response.statusCode;
}

/** Check the proxy's forwarded identities for Offer and Fee alongside the other admin routes. */
function checkIdentities(config, hook, admin, port) {
  const customer = 'b0000000-0000-4000-8000-000000000003';
  const supplied = { 'x-user-id': customer, 'x-user-role': 'CUSTOMER', 'x-admin-id': customer,
    'x-admin-user-id': customer, 'x-admin-user': 'false' };
  const host = '127.0.0.1:' + port;
  const requests = [
    ['GET', '/api/v1/admin/deposits', { 'x-user-id': admin, 'x-user-role': 'ADMIN' }],
    ['GET', '/api/v1/admin/transfers', { 'x-admin-id': admin }],
    ['GET', '/api/v1/admin/offers?excludeCancelled=true&excludeExpired=true', { 'x-admin-user-id': admin }],
    ['POST', '/api/v1/admin/offers/' + customer + '/cancel', { 'x-admin-user-id': admin }],
    ['GET', '/api/v1/admin/wallets/revenue', { 'x-admin-user-id': admin }],
    ['GET', casePath, { 'x-admin-user-id': admin }],
    ['GET', '/api/v1/admin/fees/configs', {}],
    ['POST', '/api/v1/deposits', { 'x-user-id': customer }],
    ['POST', '/api/v1/exchanges', { 'x-user-id': customer }],
    ['POST', '/api/v1/admin/fees/configs', { 'x-admin-user-id': admin }],
    ['POST', '/api/v1/admin/fees/configs/preview', { 'x-admin-user-id': admin }],
    ['GET', '/api/v1/admin/fees/rounding', { 'x-admin-user-id': admin }],
    ['PATCH', '/api/v1/admin/fees/rounding', { 'x-admin-user-id': admin }],
    ['PATCH', '/api/v1/admin/fees/configs/' + customer + '/activate', { 'x-admin-user-id': admin }],
  ];
  for (const [method, path, expected] of requests) {
    const headers = checkRoute(config, hook, method, path, { host, origin: 'http://' + host, referer: 'http://' + host + '/', ...supplied });
    assert.equal(typeof headers, 'object', path);
    const identity = Object.entries(headers).filter(([key]) => Object.hasOwn(supplied, key));
    assert.deepEqual(Object.fromEntries(identity), expected, path);
    if (hook === 'configureServer') {
      for (const key of ['origin', 'referer', 'authorization', 'cookie', 'x-service-name']) assert.equal(headers[key], undefined, path);
    }
  }
  const history = '/api/v1/admin/fees/calculations?referenceType=TRANSFER';
  assert.equal(checkRoute(config, hook, 'GET', history, { host, origin: 'http://' + host, ...supplied }), 404);
  const { proxy } = hook === 'configureServer' ? config.server : config.preview;
  assert.equal(Object.keys(proxy).some(pattern => new RegExp(pattern).test(history)), false);
  assert.equal(JSON.stringify(config.define ?? {}).includes(admin), false);
}

test('one local admin UUID covers all services and a performance process override takes precedence', async () => {
  const local = 'a0000000-0000-4000-8000-000000000001';
  const performance = 'a0000000-0000-4000-8000-000000000002';
  const files = { '.env.local': 'ADMIN_USER_ID=' + local };
  await withConfig('development', {}, files, config => {
    checkIdentities(config, 'configureServer', local, 5173);
    checkIdentities(config, 'configurePreviewServer', local, 5173);
  });
  await withConfig('performance', { ...performanceUrls, ADMIN_USER_ID: performance }, files, config => {
    checkIdentities(config, 'configureServer', performance, 5174);
  });
});

test('missing or invalid admin UUID refuses protected operations while fee reads remain available', async () => {
  for (const env of [{}, { ADMIN_USER_ID: 'invalid' }]) {
    await withConfig('development', env, {}, config => {
      const check = checkRoute.bind(null, config, 'configureServer');
      for (const route of ['deposits', 'transfers', 'offers', 'wallets/revenue']) {
        assert.equal(check('GET', '/api/v1/admin/' + route), 503, route);
      }
      assert.equal(check('GET', casePath), 503);
      assert.equal(check('POST', '/api/v1/admin/fees/configs'), 503);
      assert.equal(check('POST', '/api/v1/admin/fees/configs/preview'), 503);
      assert.equal(check('GET', '/api/v1/admin/fees/rounding'), 503);
      assert.equal(check('PATCH', '/api/v1/admin/fees/rounding'), 503);
      const configHeaders = check('GET', '/api/v1/admin/fees/configs');
      assert.equal(typeof configHeaders, 'object');
      assert.equal(configHeaders['x-admin-user-id'], undefined);
      assert.equal(check('GET', '/api/v1/admin/fees/calculations'), 404);
    });
  }
});

test('Offer filters, cancellation, fee draft previews and rounding use exact local routes and safe headers', async () => {
  const operator = 'a0000000-0000-4000-8000-000000000001';
  const customer = 'b0000000-0000-4000-8000-000000000003';
  const list = '/api/v1/admin/offers?excludeCancelled=true&excludeExpired=true&page=2';
  const cancel = '/api/v1/admin/offers/' + customer + '/cancel';
  const preview = '/api/v1/admin/fees/configs/preview';
  const rounding = '/api/v1/admin/fees/rounding';
  await withConfig('development', { ADMIN_USER_ID: operator }, {}, config => {
    for (const [server, hook] of [[config.server, 'configureServer'], [config.preview, 'configurePreviewServer']]) {
      const check = checkRoute.bind(null, config, hook);
      for (const [method, url] of [['GET', list], ['POST', cancel], ['POST', preview], ['GET', rounding], ['PATCH', rounding]]) {
        assert.equal(destination(server.proxy, url), 'http://127.0.0.1:' + (url.includes('offers') ? 8083 : 8085));
        const headers = check(method, url, { 'x-admin-id': customer, 'x-user-id': customer, 'idempotency-key': customer });
        assert.equal(headers['x-admin-user-id'], operator);
        assert.equal(headers['idempotency-key'], url === cancel ? customer : undefined);
        for (const key of ['authorization', 'cookie', 'x-admin-id', 'x-user-id', 'x-service-name']) assert.equal(headers[key], undefined);
        assert.equal(check(method, url, { origin: 'http://localhost:5123' }), 403);
        assert.equal(check(method, url, {}, '192.0.2.1'), 403);
        if (method === 'GET') assert.equal(check(method, url, { 'content-length': '1' }), 400);
        else assert.equal(check(method, url, { 'content-type': 'text/plain' }), 415);
        if (url !== list) assert.equal(check(method, url + '?extra=1'), 404);
      }
      for (const [method, url] of [['POST', list], ['GET', cancel], ['GET', preview], ['POST', rounding],
        ['PATCH', rounding + '/extra'], ['GET', '/internal/api/v1/fees/rounding']]) assert.equal(check(method, url), 404);
    }
  });
});

test('the shared admin UUID cannot be forwarded to non-loopback services', async () => {
  const remote = 'https://remote.example';
  const env = { ADMIN_USER_ID: 'a0000000-0000-4000-8000-000000000001',
    DEPOSIT_API_URL: remote, TRANSFER_API_URL: remote, OFFER_API_URL: remote, FEE_API_URL: remote };
  await withConfig('production', env, {}, config => {
    for (const hook of ['configureServer', 'configurePreviewServer']) {
      const check = checkRoute.bind(null, config, hook);
      for (const route of ['deposits', 'transfers', 'offers']) {
        assert.equal(check('GET', '/api/v1/admin/' + route), 503, route);
      }
      assert.equal(check('POST', '/api/v1/admin/fees/configs'), 503);
    }
  });
});

test('revenue and preview forward only their intended methods to loopback services', async () => {
  const admin = 'a0000000-0000-4000-8000-000000000001';
  const report = '/api/v1/admin/wallets/revenue?currency=CAD';
  const preview = '/api/v1/fees/preview';
  const participant = '/api/v1/fees/settlements/participant-preview';
  await withConfig('development', { ADMIN_USER_ID: admin }, {}, config => {
    for (const [server, hook] of [[config.server, 'configureServer'], [config.preview, 'configurePreviewServer']]) {
      assert.equal(target(server.proxy, report).target, 'http://127.0.0.1:8080');
      assert.equal(target(server.proxy, preview).target, 'http://127.0.0.1:8085');
      const check = checkRoute.bind(null, config, hook);
      for (const [method, url] of [['GET', report], ['POST', preview]]) {
        const headers = check(method, url);
        assert.equal(headers['x-admin-user-id'], url === report ? admin : undefined);
        assert.match(headers['x-correlation-id'], /^[a-f0-9-]{36}$/);
        for (const key of ['cookie', 'authorization', 'x-service-name']) assert.equal(headers[key], undefined);
        assert.equal(check(method, url, { origin: 'https://other.example' }), 403);
        assert.equal(check(method === 'GET' ? 'POST' : 'GET', url), 404);
      }
      assert.equal(check('GET', report, { 'content-length': '1' }), 400);
      assert.equal(check('POST', preview, { 'content-type': 'text/plain' }), 415);
      assert.equal(check('POST', preview + '?other=1'), 404);
      const identity = { 'x-user-id': '00000000-0000-4000-8000-000000000001' };
      assert.equal(target(server.proxy, participant).target, 'http://127.0.0.1:8085');
      const headers = check('POST', participant, { ...identity, 'idempotency-key': 'ignored' });
      assert.equal(headers['x-user-id'], identity['x-user-id']);
      for (const key of ['x-admin-user-id', 'x-service-name', 'idempotency-key', 'authorization', 'cookie']) {
        assert.equal(headers[key], undefined);
      }
      assert.equal(check('POST', preview, identity)['x-user-id'], undefined);
      assert.equal(check('POST', participant), 400);
      assert.equal(check('POST', participant, { 'x-user-id': 'invalid' }), 400);
      assert.equal(check('POST', participant, { ...identity, origin: 'https://other.example' }), 403);
      assert.equal(check('POST', participant + '?other=1', identity), 404);
      assert.equal(check('GET', participant, identity), 404);
    }
  });
  for (const env of [{}, { ADMIN_USER_ID: 'invalid' },
    { ADMIN_USER_ID: admin, WALLET_API_URL: 'https://remote.example', FEE_API_URL: 'https://remote.example' }]) {
    await withConfig(env.FEE_API_URL ? 'production' : 'development', env, {}, config => {
      assert.equal(checkRoute(config, 'configureServer', 'GET', report), 503);
      if (env.FEE_API_URL) assert.equal(checkRoute(config, 'configureServer', 'POST', preview), 503);
    });
  }
});

test('offer match history uses only the loopback Matching origin for both dev and preview', async () => {
  const origin = 'http://127.0.0.1:49100';
  const root = '/internal/admin/exchanges/offers';
  const route = `${root}/a0000000-0000-4000-8000-000000000001/matches`;
  await withConfig('development', { MATCHING_API_URL: origin }, {}, (config) => {
    for (const server of [config.server, config.preview]) {
      assert.deepEqual(target(server.proxy, `${route}?page=0&size=20`), { target: origin, changeOrigin: true });
      assert.deepEqual(target(server.proxy, route.replace('/matches', '/capacity')), { target: origin, changeOrigin: true });
      for (const invalid of [`${root}/invalid/matches`, `${route}/extra`]) {
        assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(invalid)), false);
      }
    }
  });
  for (const MATCHING_API_URL of ['https://service.example', `${origin}/unexpected-path`]) {
    await withConfig('production', { MATCHING_API_URL }, {}, (config) => {
      for (const server of [config.server, config.preview]) {
        assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(route)), false);
      }
    });
  }
});

test('case read proxy requires a configured admin UUID and a loopback Matching origin', async () => {
  const adminId = 'a0000000-0000-4000-8000-000000000002';
  const recover = `${casePath}/a0000000-0000-4000-8000-000000000001/reservation-recovery`;
  const compensate = `/internal/matching/recovery/batches/${adminId}/legs/${adminId}/recovery`;
  for (const variables of [
    {},
    { ADMIN_USER_ID: 'invalid' },
    { ADMIN_USER_ID: adminId, MATCHING_API_URL: 'https://service.example' },
    { ADMIN_USER_ID: adminId, MATCHING_API_URL: 'http://127.0.0.1:8084/unexpected-path' },
  ]) {
    await withConfig(variables.MATCHING_API_URL ? 'production' : 'development', variables, {}, (config) => {
      for (const server of [config.server, config.preview]) {
        assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(casePath)), false);
        assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(recover)), false);
        assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(compensate)), false);
      }
    });
  }
  const origin = 'http://127.0.0.1:49100';
  await withConfig('development', { ADMIN_USER_ID: adminId, MATCHING_API_URL: origin }, {}, (config) => {
    for (const server of [config.server, config.preview]) {
      assert.equal(target(server.proxy, `${casePath}?page=0`).target, origin);
      assert.equal(target(server.proxy, `${casePath}/a0000000-0000-4000-8000-000000000001?auditPage=0`).target, origin);
      assert.equal(target(server.proxy, recover).target, origin);
      assert.equal(target(server.proxy, compensate).target, origin);
      assert.equal(target(server.proxy, `${casePath}/${adminId}/stop-before-dispatch`).target, origin);
      assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(recover + '?extra=1')), false);
      assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(`${casePath}/invalid`)), false);
      assert.equal(JSON.stringify(server.proxy).includes(adminId), false);
    }
    assert.equal(JSON.stringify(config.define ?? {}).includes(adminId), false);
  });
});

test('Offer recovery proxy requires a configured operator UUID and a loopback Offer origin', async () => {
  const operator = 'a0000000-0000-4000-8000-000000000001';
  const offer = `/api/v1/offers/${operator}`;
  const recovery = `${offer}/recoveries/${operator}`;
  for (const variables of [
    {},
    { ADMIN_USER_ID: 'invalid' },
    { ADMIN_USER_ID: operator, OFFER_API_URL: 'https://service.example' },
    { ADMIN_USER_ID: operator, OFFER_API_URL: 'http://127.0.0.1:8083/unexpected-path' },
  ]) {
    await withConfig(variables.OFFER_API_URL ? 'production' : 'development', variables, {}, (config) => {
      for (const server of [config.server, config.preview]) {
        assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(`${offer}/inactive-funds`)), false);
      }
    });
  }
  const origin = 'http://127.0.0.1:49083';
  await withConfig('development', { ADMIN_USER_ID: operator, OFFER_API_URL: origin }, {}, (config) => {
    for (const server of [config.server, config.preview]) {
      for (const path of [`${offer}/inactive-funds`, `${offer}/recoveries`, recovery, `${recovery}/resume`]) {
        assert.equal(target(server.proxy, path).target, origin);
      }
      assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(`${offer}/recoveries/invalid`)), false);
      assert.equal(JSON.stringify(server.proxy).includes(operator), false);
    }
    assert.equal(JSON.stringify(config.define ?? {}).includes(operator), false);
  });
});

test('payment reads and checks use the exact loopback Deposit target in dev and preview', async () => {
  const id = 'a0000000-0000-4000-8000-000000000001';
  const origin = 'http://127.0.0.1:49082';
  const paths = ['history', 'check'].map(action => `/api/v1/admin/deposits/${id}/payment/${action}`);
  await withConfig('development', { DEPOSIT_API_URL: origin, ADMIN_USER_ID: id }, {}, config => {
    for (const server of [config.server, config.preview]) {
      for (const path of paths) assert.deepEqual(target(server.proxy, path), { target: origin, changeOrigin: true });
    }
  });
  await withConfig('production', { DEPOSIT_API_URL: 'https://remote.example', ADMIN_USER_ID: id }, {}, config => {
    for (const server of [config.server, config.preview]) {
      for (const path of paths) assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(path)), false);
    }
  });
});

test('deposit recovery exposes only the exact local Deposit route in dev and preview', async () => {
  const path = '/api/v1/admin/deposits/a0000000-0000-4000-8000-000000000001/wallet-credit/recover';
  const origin = 'http://127.0.0.1:49082';
  await withConfig('development', { DEPOSIT_API_URL: origin }, {}, config => {
    for (const server of [config.server, config.preview]) {
      assert.deepEqual(target(server.proxy, path), { target: origin, changeOrigin: true });
      for (const extra of ['?extra=1', '/another']) {
        assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(path + extra)), false);
      }
    }
  });
  await withConfig('production', { DEPOSIT_API_URL: 'https://remote.example' }, {}, config => {
    for (const server of [config.server, config.preview]) {
      assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(path)), false);
    }
  });
});

test('development and performance route protected writes to their own Transfer, Matching and Fee ports', async () => {
  const operator = 'a0000000-0000-4000-8000-000000000001';
  const customer = 'b0000000-0000-4000-8000-000000000003';
  const charge = '/internal/matching/operations/exchanges/' + customer + '/rounding/';
  const create = '/api/v1/transfers';
  const fees = '/api/v1/admin/fees/configs';
  for (const [mode, port, otherPort, urls, label] of [
    ['development', 5173, 5174, {}, 'Local'], ['performance', 5174, 5173, performanceUrls, 'Performance'],
  ]) {
    await withConfig(mode, { ...urls, ADMIN_USER_ID: operator }, {}, config => {
      const { server } = config;
      assert.equal(server.port, port);
      assert.equal(server.strictPort, true);
      assert.equal(server.host, '127.0.0.1');
      assert.equal(JSON.parse(config.define['import.meta.env.FULL_AMOUNT_LABEL']), 'Full amount · ' + label);
      for (const [key, path, fallback] of routes) {
        assert.deepEqual(target(server.proxy, path), { target: urls[key] ?? fallback, changeOrigin: true }, path);
      }
      const host = '127.0.0.1:' + port;
      const origin = 'http://' + host;
      const headers = { host, origin, referer: origin + '/fees', 'x-user-id': customer, 'idempotency-key': customer,
        'x-rehearsal-actor': 'operator', 'x-admin-id': customer, 'x-http-method-override': 'DELETE' };
      const check = (method, url, extra, remote) => checkRoute(config, 'configureServer', method, url, { ...headers, ...extra }, remote);
      for (const [method, url, expected] of [
        ['POST', create, urls.TRANSFER_API_URL ?? 'http://127.0.0.1:8087'],
        ['POST', create + '/fee-preview', urls.TRANSFER_API_URL ?? 'http://127.0.0.1:8087'],
        ['POST', charge + 'COLLECT', urls.MATCHING_API_URL ?? 'http://127.0.0.1:8084'],
        ['POST', charge + 'RELEASE', urls.MATCHING_API_URL ?? 'http://127.0.0.1:8084'],
        ['POST', fees, urls.FEE_API_URL ?? 'http://127.0.0.1:8085'],
        ['PATCH', fees + '/' + customer + '/activate', urls.FEE_API_URL ?? 'http://127.0.0.1:8085'],
      ]) {
        assert.deepEqual(target(server.proxy, url), { target: expected, changeOrigin: true });
        for (const bad of [{ host: 'localhost:' + port }, { host: '127.0.0.1:' + otherPort }, { origin: undefined },
          { origin: 'http://127.0.0.1:' + otherPort }, { referer: origin + '1/' }, { 'sec-fetch-site': 'cross-site' }]) {
          assert.equal(check(method, url, bad), 403, url);
        }
        assert.equal(check(method, url, {}, '192.0.2.1'), 403);
        const forwarded = check(method, url);
        for (const key of ['x-rehearsal-actor', 'x-service-name', 'x-admin-id', 'authorization', 'cookie', 'origin', 'referer',
          'x-http-method-override']) assert.equal(forwarded[key], undefined, url);
        const withdrawal = url.startsWith(create);
        assert.equal(forwarded['x-user-id'], withdrawal ? customer : undefined);
        assert.equal(forwarded['x-admin-user-id'], withdrawal ? undefined : operator);
        if (url.startsWith(charge)) assert.equal(check(method, url, { 'content-length': '1' }), 400);
        if (withdrawal || url.startsWith(charge)) {
          assert.equal(check('GET', url), 404);
          assert.equal(check(method, url + '?extra=1'), 404);
          assert.throws(() => target(config.preview.proxy, url));
        }
      }
      assert.equal(check('POST', create)['idempotency-key'], customer);
      assert.equal(check('POST', create, { 'idempotency-key': undefined }), 400);
      assert.equal(check('POST', create, { 'x-user-id': 'invalid' }), 400);
      assert.equal(check('POST', create + '/fee-preview', { 'content-type': 'text/plain' }), 400);
      assert.equal(check('POST', charge + 'AUTO_COLLECT'), 404);
      assert.equal(check('POST', charge + 'REFUND'), 404);
      assert.equal(check('GET', fees, { origin: 'http://127.0.0.1:' + otherPort }), 403);
    });
  }
});

test('standard modes refuse remote, mixed or incomplete service configuration at startup', async () => {
  for (const [key, , origin] of routes) {
    for (const invalid of [performanceUrls[key], 'https://example.org']) {
      await assert.rejects(withConfig('development', { [key]: invalid }, {}, assert.fail), new RegExp(key));
    }
    await assert.rejects(withConfig('performance', { ...performanceUrls, [key]: origin }, {}, assert.fail), new RegExp(key));
  }
  await assert.rejects(withConfig('performance', {}, {}, assert.fail), /dev:performance/);
  await assert.rejects(withConfig('development', { USER_API_URL: 'http://localhost:19081' }, {}, assert.fail), /USER_API_URL/);
});

test('preview and builds keep full-amount routes disabled even with a development mode name', async () => {
  for (const [mode, options] of [['production', {}], ['development', { command: 'build' }], ['performance', { isPreview: true }]]) {
    const customer = 'a0000000-0000-4000-8000-000000000001';
    await withConfig(mode, { ADMIN_USER_ID: customer }, {}, config => {
      assert.equal(JSON.parse(config.define['import.meta.env.FULL_AMOUNT_LABEL']), '');
      for (const url of ['/api/v1/transfers', '/api/v1/transfers/fee-preview',
        '/internal/matching/operations/exchanges/' + customer + '/rounding/COLLECT']) {
        for (const server of [config.server, config.preview]) assert.throws(() => target(server.proxy, url));
        for (const hook of ['configureServer', 'configurePreviewServer']) assert.equal(checkRoute(config, hook, 'POST', url), 404);
      }
    }, options);
  }
});

test('retired dashboard launches cannot silently fall back to development services', async () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(scripts.dev && scripts['dev:performance']);
  for (const mode of ['fma-local', 'fma-performance']) {
    assert.equal(scripts['dev:' + mode], undefined);
    await assert.rejects(withConfig(mode, {}, {}, assert.fail), /npm run dev:performance/);
  }
});

test('payout reads and checks require a configured operator and local Transfer target in dev and preview', async () => {
  const id = 'a0000000-0000-4000-8000-000000000001';
  const origin = 'http://127.0.0.1:49082';
  const paths = ['history', 'check'].map(action => `/api/v1/admin/transfers/${id}/payout/${action}`);
  await withConfig('development', { TRANSFER_API_URL: origin, ADMIN_USER_ID: id }, {}, config => {
    for (const server of [config.server, config.preview]) {
      for (const path of paths) assert.deepEqual(target(server.proxy, path), { target: origin, changeOrigin: true });
    }
  });
  for (const env of [{ TRANSFER_API_URL: origin, ADMIN_USER_ID: '' },
    { TRANSFER_API_URL: 'https://remote.example', ADMIN_USER_ID: id }]) {
    await withConfig('production', env, {}, config => {
      for (const server of [config.server, config.preview]) {
        for (const path of paths) assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(path)), false);
      }
    });
  }
});
