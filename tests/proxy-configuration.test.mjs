import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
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
const caseReaderEnvironment = 'MATCHING_OPERATIONS_CASES_READER_TOKEN';
const casePath = '/internal/matching/operations/exchange-cases';
const envKeys = [...routes.map(([key]) => key), caseReaderEnvironment, 'OFFER_ADMIN_USER_ID'];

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

test('case read proxy opts in only with a valid credential and a loopback Matching origin', async () => {
  const token = randomBytes(32).toString('hex');
  for (const variables of [
    {},
    { [caseReaderEnvironment]: 'invalid' },
    { [caseReaderEnvironment]: token, MATCHING_API_URL: 'https://service.example' },
    { [caseReaderEnvironment]: token, MATCHING_API_URL: 'http://127.0.0.1:8084/unexpected-path' },
  ]) {
    await withConfig('development', variables, {}, (config) => {
      for (const server of [config.server, config.preview]) {
        assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(casePath)), false);
      }
    });
  }
  const origin = 'http://127.0.0.1:49100';
  await withConfig('development', { [caseReaderEnvironment]: token, MATCHING_API_URL: origin }, {}, (config) => {
    for (const server of [config.server, config.preview]) {
      assert.equal(target(server.proxy, `${casePath}?page=0`).target, origin);
      assert.equal(target(server.proxy, `${casePath}/a0000000-0000-4000-8000-000000000001?auditPage=0`).target, origin);
      assert.equal(Object.keys(server.proxy).some(pattern => new RegExp(pattern).test(`${casePath}/invalid`)), false);
      assert.equal(JSON.stringify(server.proxy).includes(token), false);
    }
    assert.equal(JSON.stringify(config.define ?? {}).includes(token), false);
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
