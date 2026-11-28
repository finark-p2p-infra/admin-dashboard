import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

// Load the production client without a browser or additional test dependencies.
const source = await readFile(new URL('../src/features/users-wallets/api/usersApi.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const api = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; delete globalThis.sessionStorage; });

const sample = { userId: '123', firstName: 'Jo', lastName: 'Smith', email: 'jo@example.com', status: 'ACTIVE',
  createdAt: '2025-01-01T00:00:00Z', phoneNumber: null, nationality: null, countryOfResidence: null, kycStatus: 'NOT_STARTED' };
/** Build a JSON response for the API client's simulated fetch calls. */
const response = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('profile updates target the selected user and exclude the email field', async () => {
  let sent;
  globalThis.fetch = async (url, init) => { sent = {url, init}; return response(sample); };
  await api.updateProfile('123', {firstName: ' Jo ', lastName: 'Smith', phoneNumber: '', countryOfResidence: 'Canada', nationality: ''});
  assert.equal(sent.url, '/api/v1/users/me');
  assert.equal(sent.init.headers['X-User-Id'], '123');
  assert.deepEqual(JSON.parse(sent.init.body), {firstName: 'Jo', lastName: 'Smith', phoneNumber: null, countryOfResidence: 'Canada', nationality: null});
});

test('user creation sends the service contract and returns the created profile', async () => {
  let request;
  globalThis.fetch = async (url, init) => { request = { url, init }; return response(sample, 201); };
  const user = await api.createUser({ firstName: 'Jo', lastName: 'Smith', email: 'jo@example.com', phoneNumber: '', countryOfResidence: '', nationality: '', createWallet: true, currencies: ['CAD'] });
  assert.equal(request.url, '/api/v1/users');
  assert.deepEqual(JSON.parse(request.init.body), { firstName: 'Jo', lastName: 'Smith', email: 'jo@example.com', phoneNumber: null, countryOfResidence: null, nationality: null });
  assert.equal(user.id, '123');
  assert.equal(user.status, 'Active');
});

test('list forwards search, status and pagination and maps profile records', async () => {
  let url;
  globalThis.fetch = async (input) => { url = input; return response({ content: [sample], number: 1, totalElements: 25, totalPages: 2 }); };
  const result = await api.listUsers('Jo Smith', 'Active', 1);
  assert.equal(url, '/api/v1/admin/users?page=1&size=20&query=Jo+Smith&status=ACTIVE');
  assert.equal(result.content[0].name, 'Jo Smith');
  assert.equal(result.totalPages, 2);
});

test('wallet retry preserves idempotency key and body; empty selection sends nothing', async () => {
  const attempts = [];
  globalThis.fetch = async (url, init) => { attempts.push({ url, key: init.headers['Idempotency-Key'], body: init.body }); return response({ userId: '123', wallets: [] }, 201); };
  await api.createWallets('123', ['CAD', 'NGN'], 'same-key');
  await api.createWallets('123', ['CAD', 'NGN'], 'same-key');
  assert.deepEqual(attempts[0], attempts[1]);
  assert.equal(attempts[0].url, '/internal/wallets/users/123');
  assert.throws(() => api.createWallets('123', [], 'empty'));
  assert.equal(attempts.length, 2);
});

test('uncertain results and idempotency errors remain distinguishable', async () => {
  globalThis.fetch = async () => { throw new Error('connection lost'); };
  await assert.rejects(api.getUser('123'), (e) => api.uncertainOutcome(e));
  globalThis.fetch = async () => response({ errorCode: 'IDEMPOTENCY_IN_PROGRESS', message: 'Still processing' }, 409);
  await assert.rejects(api.createWallets('123', ['CAD'], 'same-key'), (e) => e.code === 'IDEMPOTENCY_IN_PROGRESS' && api.uncertainOutcome(e));
  globalThis.fetch = async () => response({ errorCode: 'IDEMPOTENCY_CONFLICT', message: 'A request with this Idempotency-Key previously failed' }, 409);
  await assert.rejects(api.createWallets('123', ['CAD'], 'same-key'), (e) => e.code === 'IDEMPOTENCY_CONFLICT');
});

test('pending wallet attempt survives a reload and clears after completion', () => {
  const data = new Map();
  globalThis.sessionStorage = { setItem: (k, v) => data.set(k, v), getItem: (k) => data.get(k) ?? null, removeItem: (k) => data.delete(k) };
  const pending = { userId: '123', currencies: ['NGN'], key: 'original-key' };
  api.savePendingWallet(pending);
  assert.deepEqual(api.getPendingWallet('123'), pending);
  assert.equal(api.getPendingWallet('another'), null);
  api.clearPendingWallet('123');
  assert.equal(api.getPendingWallet('123'), null);
});

test('wallet availability keeps the service currency choices and exact decimal balances', async () => {
  let url;
  globalThis.fetch = async (input) => { url = input; return response({ userId: '123', wallets: [{ currency: 'CAD', availableBalance: '123456789.1234', reservedBalance: '0.0001' }], availableCurrencies: ['NGN'] }); };
  const result = await api.getAvailability('123');
  assert.equal(url, '/internal/wallets/users/123/availability');
  assert.deepEqual(result.availableCurrencies, ['NGN']);
  assert.deepEqual(api.mapWallets(result), [{ currency: 'CAD', available: '123456789.1234', reserved: '0.0001' }]);
});

test('408 and 429 responses are uncertain for both user and wallet writes', async () => {
  for (const status of [408, 429]) {
    globalThis.fetch = async () => response({ message: 'Intermediate response' }, status);
    await assert.rejects(api.createUser({ firstName: 'Jo', lastName: 'Smith', email: 'jo@example.com', phoneNumber: '', countryOfResidence: '', nationality: '', createWallet: false, currencies: [] }),
      (e) => e.status === status && api.uncertainUserOutcome(e));
    await assert.rejects(api.createWallets('123', ['CAD'], 'same-key'),
      (e) => e.status === status && api.uncertainOutcome(e));
  }
  assert.equal(api.uncertainUserOutcome(new api.ApiError('duplicate', 409)), false);
  assert.equal(api.uncertainOutcome(new api.ApiError('in progress', 409)), true);
  assert.equal(api.uncertainOutcome(new api.ApiError('invalid', 400)), false);
});
