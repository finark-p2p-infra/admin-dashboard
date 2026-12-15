import assert from 'node:assert/strict';
import { after } from 'node:test';
import { createServer } from 'vite';

const loader = await createServer({
  configFile: false, server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
});
after(() => loader.close());

/** Load the production API client with its real shared dependencies and one module identity per test file. */
export function loadApi(featurePath) {
  return loader.ssrLoadModule('/src/' + (featurePath.startsWith('shared/') ? '' : 'features/') + featurePath + '.ts');
}

/** A replay changes only its diagnostic reference. The original body, actor and key must remain identical. */
export function assertSameCommand(first, replay) {
  const trace = replay.init.headers['X-Correlation-ID'];
  assert.match(trace, /^[a-f0-9-]{36}$/);
  assert.notEqual(trace, first.init.headers['X-Correlation-ID']);
  assert.deepEqual({ ...first, init: { ...first.init, headers: { ...first.init.headers, 'X-Correlation-ID': trace } } }, replay);
}
