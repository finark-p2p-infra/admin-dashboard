import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { createServer } from 'vite';

const server = await createServer({ mode: 'fee-history-verification', configFile: false, envFile: false,
  server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true } });
after(() => server.close());
const api = await server.ssrLoadModule('/src/features/deposits/api/depositsApi.ts');
const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; });

const actor = crypto.randomUUID();
const id = crypto.randomUUID();
const now = '2030-01-01T00:00:00Z';
const record = { depositId: id, depositReference: 'DEP-1', userId: crypto.randomUUID(), paymentSource: 'MANUAL',
  createdByAdminId: crypto.randomUUID(), decidedByAdminId: null, currency: 'CAD', amount: '100.0000',
  createdAt: now, status: 'PENDING', proofFileUrl: null, externalBankReference: null,
  pricing: { currency: 'CAD', grossAmount: '100', feeAmount: '1.25', netAmount: '98.75', posted: false } };
const credit = { ...record, status: 'CREDIT_PENDING', decidedByAdminId: actor,
  recovery: { action: 'RECOVER', reference: null, version: '9007199254740993' } };
const provider = { ...record, paymentSource: 'PROVIDER', paymentMethod: 'INTERAC', payment: {
  paymentId: crypto.randomUUID(), provider: 'SIMULATED', status: 'UNKNOWN', simulated: true, reviewRequired: false,
  canCheckStatus: true, walletCreditReference: 'deposit-credit-' + id, createdAt: now, updatedAt: now } };
const approve = { depositId: id, action: 'approve', key: crypto.randomUUID(),
  body: { confirmedAmount: '100.00', adminNote: 'Reviewed' } };
const reject = { depositId: id, action: 'reject', key: crypto.randomUUID(), body: { rejectionReason: 'No matching receipt' } };
const check = { depositId: id, action: 'check-credit' };
const receipt = { ...credit, verifiedBy: actor, verifiedAt: now, updatedAt: now, walletCreditIdempotencyKey: 'deposit-credit-' + id };

/** Build a signed-in projection with only the requested grants. Role labels alone must never enable a command. */
function session(...permissions) {
  return { account: { id: actor, accountType: 'ADMIN' }, roles: ['SUPER_ADMIN', 'FINANCE_ADMIN'],
    permissions: ['deposit.records.read', ...permissions], csrf: 'fixture' };
}
const finance = session('deposit.records.approve', 'deposit.records.reject', 'deposit.payment.check', 'deposit.wallet-credit.check');
const recovery = session('deposit.wallet-credit.recover');

test('require the right grant, record state and independent creator before any dispatch', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error(); };
  for (const row of [provider, { ...record, status: 'VERIFIED' }, { ...record, createdByAdminId: actor.toUpperCase() },
    { ...record, createdByAdminId: null }, { ...record, decidedByAdminId: actor }]) {
    await assert.rejects(api.actOnDeposit(approve, row, finance));
  }
  for (const who of [undefined, session(), session('deposit.records.approve.all'), { ...finance, csrf: '' },
    { ...finance, permissions: ['deposit.records.approve'] }]) await assert.rejects(api.actOnDeposit(approve, record, who));
  for (const change of [{ key: 'invalid' }, { body: { confirmedAmount: '99.9999' } },
    { body: { ...approve.body, verifiedBy: actor } }, { actor }, { depositId: crypto.randomUUID() }]) {
    await assert.rejects(api.actOnDeposit({ ...approve, ...change }, record, finance));
  }
  await assert.rejects(api.actOnDeposit(reject, provider, finance));
  await assert.rejects(api.actOnDeposit({ ...reject, body: { rejectionReason: ' ' } }, record, finance));
  await assert.rejects(api.actOnDeposit(check, record, finance));
  await assert.rejects(api.checkPayment(provider, recovery));
  await assert.rejects(api.recoverDeposit(credit, 'Reviewed', true, finance));
  assert.equal(calls, 0);
});

test('uncertain decisions retain the exact key and terms for an explicit retry using fresh CSRF', async () => {
  for (const command of [approve, reject]) {
    const calls = [];
    globalThis.fetch = async (path, init) => {
      calls.push({ path, init });
      if (calls.length === 1) throw new Error('private');
      return Response.json(command === approve ? receipt : { ...record, status: 'REJECTED', updatedAt: now, ...reject.body });
    };
    await assert.rejects(api.actOnDeposit(command, record, finance), error => !error.message.includes('private'));
    assert.equal(calls.length, 1);
    assert.equal(await api.actOnDeposit(command, record, { ...finance, csrf: 'renewed' }),
      command === approve ? 'CREDIT_PENDING' : 'REJECTED');
    assert.equal(calls.length, 2);
    for (const [index, { path, init }] of calls.entries()) {
      assert.equal(path, `/api/v1/admin/deposits/${id}/${command.action}`);
      assert.equal(init.method, 'POST');
      assert.equal(init.credentials, 'same-origin');
      assert.equal(init.redirect, 'error');
      assert.equal(init.cache, 'no-store');
      assert.equal(init.headers['X-CSRF-TOKEN'], index ? 'renewed' : 'fixture');
      assert.equal(init.headers['Idempotency-Key'], command.key);
      assert.equal(init.body, JSON.stringify(command.body));
      assert.deepEqual(Object.keys(init.headers).sort(), ['Content-Type', 'Idempotency-Key', 'X-CSRF-TOKEN', 'X-Correlation-ID']);
    }
  }
});

test('both enquiries are explicit, bodyless and unkeyed, with independent permissions', async () => {
  const calls = [];
  globalThis.fetch = async (path, init) => {
    calls.push({ path, init });
    return Response.json(path.endsWith('/check') ? provider : receipt);
  };
  await api.checkPayment(provider, session('deposit.payment.check'));
  await api.actOnDeposit(check, credit, session('deposit.wallet-credit.check'));
  assert.deepEqual(calls.map(call => call.path), ['payment/check', 'wallet-credit/retry'].map(s => `/api/v1/admin/deposits/${id}/${s}`));
  for (const { init } of calls) {
    assert.equal(init.method, 'POST');
    assert.equal(init.body, undefined);
    assert.deepEqual(Object.keys(init.headers).sort(), ['X-CSRF-TOKEN', 'X-Correlation-ID']);
  }
});

test('resume requires the reviewed version, reference and confirmation, without a decision key', async () => {
  const reference = crypto.randomUUID();
  const resume = { ...credit, recovery: { ...credit.recovery, action: 'RESUME', reference } };
  let count = 0;
  globalThis.fetch = async (path, init) => {
    count++;
    assert.equal(path, `/api/v1/admin/deposits/${id}/wallet-credit/recover`);
    assert.equal(init.headers['X-CSRF-TOKEN'], 'fixture');
    assert.equal(init.headers['Idempotency-Key'], undefined);
    assert.deepEqual(JSON.parse(init.body), { userId: record.userId, confirmedAmount: record.amount, currency: 'CAD',
      confirmation: 'PAYMENT_RECEIVED_AND_NOT_REVERSED', version: credit.recovery.version, recoveryId: reference, reason: 'Reviewed' });
    return Response.json({ depositId: id, status: 'CREDIT_PENDING', outcome: 'RECOVERY_PENDING', recoveryId: reference,
      correlationId: crypto.randomUUID(), ledgerEntryId: null, pricing: credit.pricing });
  };
  await assert.rejects(api.recoverDeposit(resume, 'Reviewed', false, recovery));
  await assert.rejects(api.recoverDeposit({ ...resume, recovery: { ...resume.recovery, action: 'WAIT' } }, 'Reviewed', true, recovery));
  assert.equal((await api.recoverDeposit(resume, 'Reviewed', true, recovery)).outcome, 'RECOVERY_PENDING');
  assert.equal(count, 1);
});

test('discard mismatched financial receipts, invalid attribution and a late result after logout', async () => {
  for (const change of [{ verifiedBy: crypto.randomUUID() }, { amount: '99.99' }, { walletCreditIdempotencyKey: 'other' },
    { pricing: null }, { pricing: { ...receipt.pricing, posted: true } }, { pricing: { ...receipt.pricing, feeAmount: '3' } }]) {
    globalThis.fetch = async () => Response.json({ ...receipt, ...change });
    await assert.rejects(api.actOnDeposit(approve, record, finance), /invalid action result/);
  }
  globalThis.fetch = async () => Response.json({ ...record, decidedByAdminId: 'unknown' });
  await assert.rejects(api.getDeposit(id), /invalid deposit details/);
  const controller = new AbortController();
  globalThis.fetch = async () => { controller.abort(); return Response.json(receipt); };
  await assert.rejects(api.actOnDeposit(approve, record, finance, controller.signal), { name: 'AbortError' });
});
