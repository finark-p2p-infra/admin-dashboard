import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const origin = 'http://127.0.0.1:5173';
const source = await readFile(new URL('../src/shared/http/dashboardFetchInterceptor.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const moduleUrl = `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`;

/** Install a fresh interceptor against a test-specific browser window and fetch function. */
async function interceptFetch(t, send) {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const dashboardWindow = { location: { origin }, fetch: send };
  globalThis.window = dashboardWindow;
  globalThis.document = { baseURI: `${origin}/offers` };
  t.after(() => {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  });

  const interceptor = await import(`${moduleUrl}#${encodeURIComponent(t.name)}`);
  interceptor.installDashboardFetchInterceptor();
  return { ...interceptor, dashboardWindow };
}

/** Create a response promise the test can resolve after checking the loading state. */
function deferredResponse() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test('a session check never blocks the account menu or sign-out behind the business backdrop', async (t) => {
  const session = deferredResponse();
  const { dashboardWindow, hasPendingDashboardRequests } = await interceptFetch(t, () => session.promise);
  const pending = dashboardWindow.fetch('/api/v1/session');
  assert.equal(hasPendingDashboardRequests(), false);
  session.resolve(new Response());
  await pending;
});

test('dashboard loading remains active until both overlapping requests finish', async (t) => {
  const first = deferredResponse();
  const second = deferredResponse();
  const calls = [];
  const interceptor = await interceptFetch(t, (input, init) => {
    calls.push([input, init]);
    return calls.length === 1 ? first.promise : second.promise;
  });
  const { dashboardWindow, hasPendingDashboardRequests, subscribeToDashboardRequests } = interceptor;
  const transitions = [];
  const unsubscribe = subscribeToDashboardRequests(() => transitions.push(hasPendingDashboardRequests()));
  const interceptedFetch = dashboardWindow.fetch;
  interceptor.installDashboardFetchInterceptor();
  assert.equal(dashboardWindow.fetch, interceptedFetch);
  assert.equal(hasPendingDashboardRequests(), false);

  const input = '/api/v1/offers';
  const init = { method: 'POST', headers: { 'Idempotency-Key': 'test-key' }, body: '{"amount":"12.3456"}' };
  const request = new Request(`${origin}/internal/wallets/users/test/ledger`);
  const offer = dashboardWindow.fetch(input, init);
  const ledger = dashboardWindow.fetch(request);
  assert.equal(calls[0][0], input);
  assert.equal(calls[0][1], init);
  assert.equal(calls[1][0], request);
  assert.equal(hasPendingDashboardRequests(), true);

  const ledgerResponse = new Response('ledger');
  second.resolve(ledgerResponse);
  assert.equal(await ledger, ledgerResponse);
  assert.equal(hasPendingDashboardRequests(), true);

  const conflictResponse = new Response('conflict', { status: 409 });
  first.resolve(conflictResponse);
  assert.equal(await offer, conflictResponse);
  assert.equal(hasPendingDashboardRequests(), false);
  assert.deepEqual(transitions, [true, false]);
  unsubscribe();
});

test('network failures and cancelled requests clear loading and preserve the original errors', async (t) => {
  const networkError = new TypeError('Network unavailable');
  const abortError = new DOMException('Request cancelled', 'AbortError');
  const controller = new AbortController();
  const { dashboardWindow, hasPendingDashboardRequests } = await interceptFetch(t, (input, init) => {
    if (input === '/api/v1/offers') return Promise.reject(networkError);

    assert.equal(init.signal, controller.signal);
    return new Promise((_, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
    });
  });
  const failed = dashboardWindow.fetch('/api/v1/offers');
  const cancelled = dashboardWindow.fetch(new URL(`${origin}/internal/wallets`), { signal: controller.signal });

  assert.equal(hasPendingDashboardRequests(), true);
  await assert.rejects(failed, (error) => error === networkError);
  assert.equal(hasPendingDashboardRequests(), true);
  controller.abort(abortError);
  await assert.rejects(cancelled, (error) => error === abortError);
  assert.equal(hasPendingDashboardRequests(), false);
});

test('asset and cross-origin fetches bypass the dashboard loading indicator', async (t) => {
  const { promise, resolve } = deferredResponse();
  const { dashboardWindow, hasPendingDashboardRequests, subscribeToDashboardRequests } = await interceptFetch(t, () => promise);
  const transitions = [];
  const unsubscribe = subscribeToDashboardRequests(() => transitions.push(hasPendingDashboardRequests()));

  const asset = dashboardWindow.fetch('/assets/dashboard.svg');
  const externalApi = dashboardWindow.fetch('https://example.net/api/users');
  assert.equal(asset, promise);
  assert.equal(externalApi, promise);
  assert.equal(hasPendingDashboardRequests(), false);
  resolve(new Response('result'));
  await Promise.all([asset, externalApi]);
  assert.deepEqual(transitions, []);
  unsubscribe();
});
