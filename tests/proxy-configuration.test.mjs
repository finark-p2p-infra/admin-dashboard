import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
const caseReaderEnvironment = 'MATCHING_OPERATIONS_CASES_READER_ID';
const casePath = '/internal/matching/operations/exchange-cases';
const envKeys = [...routes.map(([key]) => key), caseReaderEnvironment, 'OFFER_ADMIN_USER_ID', 'FEE_ADMIN_USER_ID'];

/**
 * Load the real Vite config with isolated environment files and process overrides.
 * @param {string} mode Vite mode, such as development or production
 * @param {Record<string, string>} variables environment variables for this load
 * @param {Record<string, string>} files environment file names and contents
 * @param {(config: any) => void | Promise<void>} check assertions against the loaded config
 */
async function withConfig(mode, variables, files, check) {
  const previousCwd = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), 'dashboard-proxy-config-'));
  const previous = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  try {
    for (const key of envKeys) delete process.env[key];
    Object.assign(process.env, variables);
    for (const [name, contents] of Object.entries(files)) writeFileSync(join(dir, name), contents);
    process.chdir(dir);
    const loaded = await loadConfigFromFile({ command: 'serve', mode }, configPath);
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

test('dev and preview use the existing eight service defaults', async () => {
  for (const mode of ['development', 'production']) {
    await withConfig(mode, {}, {}, (config) => {
      for (const server of [config.server, config.preview]) {
        assert.equal(server.host, '127.0.0.1');
        for (const [, path, expected] of routes) assert.equal(target(server.proxy, path), expected, path);
      }
    });
  }
});

test('dev and preview use the configured environment override for every service', async () => {
  const overrides = Object.fromEntries(routes.map(([key], index) => [key, `http://127.0.0.1:${9100 + index}`]));
  for (const mode of ['development', 'production']) {
    await withConfig(mode, overrides, {}, (config) => {
      for (const server of [config.server, config.preview]) {
        for (const [key, path] of routes) assert.equal(target(server.proxy, path), overrides[key], path);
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
    assert.equal(target(config.server.proxy, '/api/v1/admin/users'), 'http://127.0.0.1:9205');
    assert.equal(target(config.server.proxy, '/internal/wallets/currencies'), 'http://127.0.0.1:9202');
  });
  await withConfig('development', { USER_API_URL: 'http://127.0.0.1:9206' }, files, (config) => {
    assert.equal(target(config.server.proxy, '/api/v1/admin/users'), 'http://127.0.0.1:9206');
  });
  await withConfig('development', { USER_API_URL: '' }, files, (config) => {
    assert.equal(target(config.server.proxy, '/api/v1/admin/users'), 'http://127.0.0.1:8081');
  });
  await withConfig('development', {}, { ...files, '.env.development.local': 'USER_API_URL=\n' }, (config) => {
    assert.equal(target(config.server.proxy, '/api/v1/admin/users'), 'http://127.0.0.1:8081');
  });
});

/** Run a configured Vite guard with browser-supplied identity headers and capture its routing decision. */
function checkFeeRoute(config, hook, method, url, overrides = {}) {
  const plugin = config.plugins.flat().find(item => item?.name === 'local-api-routes');
  let guard;
  plugin[hook]({ middlewares: { use(fn) { guard = fn; } } });
  const headers = { host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173', 'content-type': 'application/json',
    'x-admin-user-id': 'untrusted', 'x-service-name': 'untrusted', authorization: 'untrusted', cookie: 'untrusted', ...overrides };
  const response = Object.assign(new EventEmitter(), { setHeader() {}, end() {} });
  let forwarded;
  guard({ method, url, headers, socket: { remoteAddress: '127.0.0.1' } }, response, () => { forwarded = headers; });
  return forwarded ?? response.statusCode;
}

test('revenue and preview forward only their intended methods to loopback services', async () => {
  const admin = 'a0000000-0000-4000-8000-000000000001';
  const report = '/api/v1/admin/wallets/revenue?currency=CAD';
  const preview = '/api/v1/fees/preview';
  await withConfig('development', { FEE_ADMIN_USER_ID: admin }, {}, config => {
    for (const [server, hook] of [[config.server, 'configureServer'], [config.preview, 'configurePreviewServer']]) {
      assert.equal(target(server.proxy, report).target, 'http://127.0.0.1:8080');
      assert.equal(target(server.proxy, preview).target, 'http://127.0.0.1:8085');
      const check = checkFeeRoute.bind(null, config, hook);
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
    }
  });
  for (const env of [{}, { FEE_ADMIN_USER_ID: 'invalid' },
    { FEE_ADMIN_USER_ID: admin, WALLET_API_URL: 'https://remote.example', FEE_API_URL: 'https://remote.example' }]) {
    await withConfig('development', env, {}, config => {
      assert.equal(checkFeeRoute(config, 'configureServer', 'GET', report), 503);
      if (env.FEE_API_URL) assert.equal(checkFeeRoute(config, 'configureServer', 'POST', preview), 503);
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
    await withConfig('development', { MATCHING_API_URL }, {}, (config) => {
      for (const server of [config.server, config.preview]) {
        assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(route)), false);
      }
    });
  }
});

test('case read proxy requires a configured reader UUID and a loopback Matching origin', async () => {
  const readerId = 'a0000000-0000-4000-8000-000000000002';
  const recover = `${casePath}/a0000000-0000-4000-8000-000000000001/reservation-recovery`;
  const compensate = `/internal/matching/recovery/batches/${readerId}/legs/${readerId}/recovery`;
  for (const variables of [
    {},
    { [caseReaderEnvironment]: 'invalid' },
    { [caseReaderEnvironment]: readerId, MATCHING_API_URL: 'https://service.example' },
    { [caseReaderEnvironment]: readerId, MATCHING_API_URL: 'http://127.0.0.1:8084/unexpected-path' },
  ]) {
    await withConfig('development', variables, {}, (config) => {
      for (const server of [config.server, config.preview]) {
        assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(casePath)), false);
        assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(recover)), false);
        assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(compensate)), false);
      }
    });
  }
  const origin = 'http://127.0.0.1:49100';
  await withConfig('development', { [caseReaderEnvironment]: readerId, MATCHING_API_URL: origin }, {}, (config) => {
    for (const server of [config.server, config.preview]) {
      assert.equal(target(server.proxy, `${casePath}?page=0`).target, origin);
      assert.equal(target(server.proxy, `${casePath}/a0000000-0000-4000-8000-000000000001?auditPage=0`).target, origin);
      assert.equal(target(server.proxy, recover).target, origin);
      assert.equal(target(server.proxy, compensate).target, origin);
      assert.equal(target(server.proxy, `${casePath}/${readerId}/stop-before-dispatch`).target, origin);
      assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(recover + '?extra=1')), false);
      assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(`${casePath}/invalid`)), false);
      assert.equal(JSON.stringify(server.proxy).includes(readerId), false);
    }
    assert.equal(JSON.stringify(config.define ?? {}).includes(readerId), false);
  });
});

test('Offer recovery proxy requires a configured operator UUID and a loopback Offer origin', async () => {
  const operator = 'a0000000-0000-4000-8000-000000000001';
  const offer = `/api/v1/offers/${operator}`;
  const recovery = `${offer}/recoveries/${operator}`;
  for (const variables of [
    {},
    { OFFER_ADMIN_USER_ID: 'invalid' },
    { OFFER_ADMIN_USER_ID: operator, OFFER_API_URL: 'https://service.example' },
    { OFFER_ADMIN_USER_ID: operator, OFFER_API_URL: 'http://127.0.0.1:8083/unexpected-path' },
  ]) {
    await withConfig('development', variables, {}, (config) => {
      for (const server of [config.server, config.preview]) {
        assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(`${offer}/inactive-funds`)), false);
      }
    });
  }
  const origin = 'http://127.0.0.1:49083';
  await withConfig('development', { OFFER_ADMIN_USER_ID: operator, OFFER_API_URL: origin }, {}, (config) => {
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

test('deposit recovery exposes only the exact local Deposit route in dev and preview', async () => {
  const path = '/api/v1/admin/deposits/a0000000-0000-4000-8000-000000000001/wallet-credit/recover';
  const origin = 'http://127.0.0.1:19082';
  await withConfig('development', { DEPOSIT_API_URL: origin }, {}, config => {
    for (const server of [config.server, config.preview]) {
      assert.deepEqual(target(server.proxy, path), { target: origin, changeOrigin: true });
      for (const extra of ['?extra=1', '/another']) {
        assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(path + extra)), false);
      }
    }
  });
  await withConfig('development', { DEPOSIT_API_URL: 'https://remote.example' }, {}, config => {
    for (const server of [config.server, config.preview]) {
      assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(path)), false);
    }
  });
});

test('full-amount modes pin one gateway, refuse cross-origin writes and prevent simulated authority injection', async () => {
  const user = 'a0000000-0000-4000-8000-000000000001';
  const charge = '/internal/matching/operations/exchanges/' + user + '/rounding/';
  const create = '/api/v1/transfers';
  for (const [mode, port, gateway] of [['fma-local', 5183, 19180], ['fma-performance', 5184, 19280]]) {
    await withConfig(mode, { USER_API_URL: 'https://example.com', WALLET_API_URL: 'http://127.0.0.1:8080' }, {}, config => {
      const { server } = config;
      assert.equal(server.port, port);
      assert.equal(server.strictPort, true);
      for (const proxy of Object.values(server.proxy)) assert.equal(proxy.target, 'http://127.0.0.1:' + gateway);
      const host = '127.0.0.1:' + port;
      const origin = 'http://' + host;
      const headers = { host, origin, referer: origin + '/', 'x-rehearsal-actor': 'operator', 'x-user-id': user, 'idempotency-key': user };
      const post = (url, extra) => checkFeeRoute(config, 'configureServer', 'POST', url, { ...headers, ...extra });
      for (const url of [create, create + '/fee-preview', charge + 'COLLECT', charge + 'RELEASE']) {
        assert.equal(target(server.proxy, url).target, 'http://127.0.0.1:' + gateway);
        for (const bad of [{ host: 'localhost:' + port }, { origin: undefined }, { origin: 'https://example.com' },
          { referer: origin + '1/' }, { 'sec-fetch-site': 'cross-site' }]) assert.equal(post(url, bad), 403);
        const forwarded = post(url);
        assert.equal(typeof forwarded, 'object');
        for (const key of ['x-rehearsal-actor', 'x-service-name', 'authorization', 'cookie', 'referer']) assert.equal(forwarded[key], undefined);
        if (url.startsWith(charge)) {
          assert.equal(forwarded['x-admin-user-id'], '11111111-1111-4111-8111-111111111111');
          assert.equal(forwarded['x-user-id'], undefined);
          assert.equal(post(url, { 'content-length': '1' }), 400);
        } else assert.equal(forwarded['x-user-id'], user);
      }
      assert.equal(post(create, { 'idempotency-key': undefined }), 400);
      assert.equal(post('/api/v1/admin/fees/configs'), 403);
      for (const action of ['STOP_AND_RELEASE', 'REFUND']) assert.throws(() => target(server.proxy, charge + action));
    });
  }
  await withConfig('development', {}, {}, config => {
    for (const url of [create, charge + 'COLLECT']) assert.throws(() => target(config.server.proxy, url));
  });
});
