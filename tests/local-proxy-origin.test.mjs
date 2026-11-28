import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadConfigFromFile } from 'vite';

const path = fileURLToPath(new URL('../vite.config.ts', import.meta.url));
const loaded = await loadConfigFromFile({ command: 'serve', mode: 'test' }, path);
const plugin = loaded.config.plugins.flat().find((item) => item?.name === 'local-api-routes');
let middleware;
plugin.configureServer({ middlewares: { use(fn) { middleware = fn; } } });
const id = '00000000-0000-4000-8000-000000000001';

/** Run the real route guard without binding a network port or reaching Matching. */
function guard(method, url, headers) {
  const state = { next: false, status: undefined, body: '' };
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

test('read routes and the route allowlist retain their existing behavior', () => {
  assert.equal(guard('GET', '/internal/admin/exchanges?page=0', {}).next, true);
  assert.equal(guard('GET', `/internal/admin/exchanges/${id}`, {}).next, true);
  assert.equal(guard('POST', '/internal/admin/exchanges', {}).status, 404);
});
