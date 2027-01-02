import { after, afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const loader = await createServer({ configFile: false, mode: 'fee-history-verification',
  server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true } });
after(() => loader.close());
const api = await loader.ssrLoadModule('/src/features/users-wallets/api/usersApi.ts');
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
  await assert.rejects(api.getCurrencyMetadata(), error => error.status === 403);
  assert.throws(() => api.getAvailability(userId), error => error.status === 403);
  assert.throws(() => api.createWallets(userId, ['CAD'], 'test'), error => error.status === 403);
  assert.equal(calls, 0);
});

test('do not accept a conflicting creation receipt or a different selected profile', async () => {
  globalThis.fetch = async (_, init) => Response.json({ ...profile, email: 'other@example.test' },
    { status: init.method === 'POST' ? 201 : 200 });
  await assert.rejects(api.createUser(profile, session), err => api.uncertainUserOutcome(err));
  await assert.rejects(api.updateProfile(userId.slice(0, -1) + '3', profile, session));
});
