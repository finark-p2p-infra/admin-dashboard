import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { loadApi } from './load-api.mjs';

const { bindPageLogout } = await loadApi('account/api/logout');

/** Install a disposable document and origin store. Real tab coordination is exercised in Chrome. */
function browser(t) {
  const tags = [{ content: randomBytes(32).toString('base64url') }];
  const values = new Map();
  const calls = [];
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  const globals = {
    document: { head: { querySelectorAll: () => tags } },
    navigator: { locks: { request: (_key, task) => task() } },
    localStorage: storage,
    fetch: async (...args) => {
      calls.push(args);
      return new Response(null, { status: 204 });
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  return { tags, calls, values, storage };
}

test('only an original, unambiguous page proof can bind sign-out', async t => {
  const { tags, calls } = browser(t);
  const [tag] = tags;
  tags.push(tag);
  assert.equal(await bindPageLogout(), undefined);
  tags.length = 0;
  assert.equal(await bindPageLogout(), undefined);
  for (const content of ['bad', 'A'.repeat(43) + '=', 'A'.repeat(42) + 'B']) {
    tags[0] = { content };
    assert.equal(await bindPageLogout(), undefined);
  }
  assert.equal(calls.length, 0);
});

test('send once with no caller target and keep the denial scoped to the original login', async t => {
  const { tags, calls, values } = browser(t);
  const login = await bindPageLogout();
  const original = tags[0].content;
  tags[0].content = randomBytes(32).toString('base64url');
  assert.equal(await login.submit(), 'signed-out');
  assert.equal(await login.submit(), 'logout-blocked');
  assert.equal(calls.length, 1);
  const [[path, { headers, signal, ...init }]] = calls;
  assert.equal(path, '/api/v1/session/logout');
  assert.ok(signal instanceof AbortSignal && headers['X-CSRF-Token'] === original);
  assert.deepEqual(Object.keys(headers).sort(), ['Accept', 'X-CSRF-Token']);
  assert.deepEqual(init, {
    method: 'POST', mode: 'same-origin', credentials: 'same-origin', cache: 'no-store',
    referrerPolicy: 'strict-origin', redirect: 'error',
  });
  assert.ok(!JSON.stringify([...values]).includes(original));
  assert.equal((await bindPageLogout()).blocked(), false);
});

test('only a valid pending response reports acceptance, and uncertainty never retries', async t => {
  const { tags } = browser(t);
  const pending = { status: 'REVOCATION_PENDING' };
  for (const [reply, expected = 'logout-uncertain'] of [
    [() => Response.json(pending, { status: 202 }), 'logout-pending'],
    [() => Response.json({ ...pending, extra: true }, { status: 202 })],
    [() => new Response(JSON.stringify(pending), { status: 202 })],
    [() => Response.json(pending, { status: 200 })],
    [() => ({ status: 204, arrayBuffer: () => new ArrayBuffer(1) })],
    [() => new Response(null, { status: 401 })],
    [() => new Response(null, { status: 403 })],
    [() => new Response(null, { status: 503 })],
    [() => { throw new Error('Response lost'); }],
  ]) {
    tags[0].content = randomBytes(32).toString('base64url');
    let count = 0;
    globalThis.fetch = async () => { count++; return reply(); };
    const login = await bindPageLogout();
    assert.equal(await login.submit(), expected);
    assert.equal((await bindPageLogout()).blocked(), true);
    assert.equal(await login.submit(), 'logout-blocked');
    assert.equal(count, 1);
  }
});

test('reserve space before displaying an account so reaching quota cannot prevent the denial', async t => {
  const { tags, values, storage } = browser(t);
  const login = await bindPageLogout();
  storage.setItem = (key, value) => {
    if (!values.has(key) || values.get(key).length < value.length) throw new DOMException('', 'QuotaExceededError');
    values.set(key, value);
  };
  assert.equal(await login.submit(), 'signed-out');
  assert.equal(login.blocked(), true);
  tags[0].content = randomBytes(32).toString('base64url');
  assert.equal(await bindPageLogout(), undefined);
});
