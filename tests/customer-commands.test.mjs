import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const loader = await createServer({ configFile: false, mode: 'fee-history-verification',
  server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true } });
after(() => loader.close());
const api = await loader.ssrLoadModule('/src/features/users-wallets/api/usersApi.ts');
const lookup = await loader.ssrLoadModule('/src/features/users-wallets/components/WalletHistory.tsx');
const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; });
const userId = '00000000-0000-4000-8000-000000000012';
const profile = { userId, firstName: 'Test', lastName: 'Person', email: 'test@example.test',
  phoneNumber: '', nationality: '', countryOfResidence: '', status: 'ACTIVE', kycStatus: 'NOT_STARTED',
  createdAt: '2026-01-01T00:00:00Z' };
const session = { permissions: Object.values(api.profileGrants), csrf: 'test-form-proof' };

test('customer creation and edits use exact methods, CSRF and no actor headers or customer binding in the body', async () => {
  const requests = [];
  globalThis.fetch = async (path, init) => {
    requests.push([init.method, path]);
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.cache, 'no-store');
    assert.equal(new Headers(init.headers).get('x-csrf-token'), session.csrf);
    assert.doesNotMatch([...new Headers(init.headers).keys()].join(' '), /user-id|authorization|service-name/);
    assert.doesNotMatch(init.body, /userId|status|kycStatus|csrf/);
    if (init.method === 'PATCH') assert.ok(!Object.hasOwn(JSON.parse(init.body), 'email'));
    return Response.json(profile, { status: init.method === 'PATCH' ? 200 : 201 });
  };
  assert.equal((await api.createUser(profile, session)).id, userId);
  assert.equal((await api.updateProfile(userId, profile, session)).id, userId);
  assert.deepEqual(requests, [['POST', '/api/v1/users'], ['PATCH', '/api/v1/admin/users/' + userId]]);
});

test('refuse local identity fallback and commands without their own permission', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error(); };
  const reader = { ...session, permissions: ['user.profiles.read'] };
  await assert.rejects(api.createUser(profile, reader));
  await assert.rejects(api.updateProfile(userId, profile, reader));
  await assert.rejects(api.updateProfile(userId, profile));
  await assert.rejects(api.updateProfile('me', profile, session));
  await assert.rejects(api.createUser(profile, { ...session, csrf: '' }));
  assert.throws(() => api.getAvailability('../me'));
  assert.throws(() => api.createWallets(userId, ['CAD'], userId, session), error => error.status === 403);
  assert.equal(calls, 0);
});

test('do not accept a conflicting creation receipt or a different selected profile', async () => {
  globalThis.fetch = async (_, init) => Response.json({ ...profile, email: 'other@example.test' },
    { status: init.method === 'POST' ? 201 : 200 });
  await assert.rejects(api.createUser(profile, session), err => api.uncertainUserOutcome(err));
  await assert.rejects(api.updateProfile(userId.slice(0, -1) + '3', profile, session));
});

const walletSession = { ...session, account: { id: 'operator' }, permissions: Object.values(api.walletGrants) };
const key = '00000000-0000-4000-8000-000000000111';
const wallet = { userId, walletId: key, currency: 'CAD', availableBalance: '9876543210123456.1234', reservedBalance: '0.0001' };

test('private wallet reads preserve exact values and reject mismatched owners or stale pages', async () => {
  const requests = [];
  let mismatched = false;
  globalThis.fetch = async (path, init) => {
    requests.push(path);
    assert.equal(init.cache, 'no-store');
    assert.equal(init.credentials, 'same-origin');
    if (path.endsWith('/currencies')) return Response.json({ currencies: ['CAD'], minorUnits: { CAD: 2 } });
    if (path.endsWith('/availability')) return Response.json({ userId, availableCurrencies: ['GBP'],
      wallets: [mismatched ? { ...wallet, userId: key } : wallet] });
    const bucket = path.includes('RESERVED') ? 'RESERVED' : 'AVAILABLE';
    return new Response('{"page":1,"size":20,"totalElements":21,"content":[{"ledgerEntryId":"entry","amount":9876543210123456.1234,'
      + '"balanceAfter":0.0001,"balanceType":"' + bucket + '","currency":"CAD","createdAt":"2026-12-01T00:00:00Z","direction":"IN"}]}',
      { headers: { 'Content-Type': 'application/json' } });
  };
  assert.equal((await api.getCurrencyMetadata()).minorUnits.CAD, 2);
  assert.equal((await api.getAvailability(userId)).wallets[0].availableBalance, wallet.availableBalance);
  for (const bucket of ['AVAILABLE', 'RESERVED']) {
    const page = await lookup.loadHistory(userId, bucket, 1);
    assert.equal(page.content[0].amount, wallet.availableBalance);
    assert.equal(page.content[0].balanceAfter, wallet.reservedBalance);
    assert.ok(requests.at(-1).endsWith('/ledger?affectedBalanceType=' + bucket + '&page=1&size=20'));
  }
  mismatched = true;
  await assert.rejects(api.getAvailability(userId));
  await assert.rejects(lookup.loadHistory(userId, 'RESERVED', 0));
  assert.ok(requests.every(path => path.startsWith('/api/v1/admin/wallets/')));
});

test('a lost wallet response keeps the exact owner, selection and key private to this operator', async () => {
  const data = new Map();
  globalThis.sessionStorage = { setItem: (k, v) => data.set(k, v), getItem: k => data.get(k), removeItem: k => data.delete(k) };
  try {
    const calls = [];
    globalThis.fetch = async (path, init) => {
      assert.equal(new Headers(init.headers).get('X-CSRF-TOKEN'), session.csrf);
      assert.equal(new Headers(init.headers).get('Idempotency-Key'), key);
      assert.equal(path, '/api/v1/admin/wallets/users/' + userId);
      calls.push(init.body);
      if (calls.length === 1) throw new TypeError('unavailable');
      return Response.json({ userId, wallets: [wallet] }, { status: 201 });
    };
    const pending = { userId, currencies: ['CAD'], key };
    api.savePendingWallet(pending, walletSession);
    await assert.rejects(api.createWallets(userId, pending.currencies, key, walletSession), api.uncertainOutcome);
    assert.equal(api.getPendingWallet(userId, { account: { id: 'other' } }), null);
    const saved = api.getPendingWallet(userId, walletSession);
    await api.createWallets(saved.userId, saved.currencies, saved.key, walletSession);
    assert.deepEqual(calls, ['{"currencies":["CAD"]}', '{"currencies":["CAD"]}']);
    api.clearPendingWallet(userId, walletSession);
    assert.equal(data.size, 0);
    assert.throws(() => api.createWallets(userId, [], key, walletSession));
  } finally { delete globalThis.sessionStorage; }
});
