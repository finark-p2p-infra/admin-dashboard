import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

/** Load the signed-in product mode without starting a network listener or the local actor proxy. */
async function client(simulation) {
  const server = await createServer({ mode: 'fee-history-verification', configFile: false, envFile: false,
    server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
    define: { 'import.meta.env.VITE_DEPOSIT_SIMULATION_ENABLED': JSON.stringify(String(simulation)) } });
  after(() => server.close());
  return server.ssrLoadModule('/src/features/deposits/api/createDepositApi.ts');
}
const api = await client(true);
const manual = await client(false);
const session = { csrf: 'fixture', permissions: ['deposit.records.create', 'user.profiles.read', 'wallet.balances.read', 'fee.pricing.preview'] };
const units = { CAD: 2, NGN: 2 };
const customerId = crypto.randomUUID();
const draft = { userId: customerId, paymentSource: 'MANUAL', amount: '100.00', currency: 'CAD', externalBankReference: 'TEST' };
const price = { feeConfigId: crypto.randomUUID(), feeConfigVersion: 1, feeCalculationId: crypto.randomUUID(),
  calculatedAt: '2030-01-01T00:00:00Z', feeType: 'DEPOSIT_FEE', feeCurrency: 'CAD', deductionSide: 'SOURCE',
  grossAmount: 100, totalDebitAmount: 100, feeAmount: 10, netAmount: 90 };
const terms = { currency: 'CAD', grossAmount: '100', feeAmount: '10', netAmount: '90' };
const saved = { ...draft, confirmedPricing: terms, key: crypto.randomUUID() };
const receipt = { depositId: crypto.randomUUID(), depositReference: 'DEP-CAD-FIXTURE', currency: 'CAD', amount: 100,
  paymentSource: 'MANUAL', simulated: false, paymentStatus: null, status: 'PENDING', createdAt: price.calculatedAt,
  pricing: { ...terms, posted: false }, instructions: { method: 'INTERAC', currency: 'CAD', referenceNote: 'DEP-CAD-FIXTURE' } };

test('review and replay preserve the approved terms and only use the current session', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, ...init });
    if (calls.length === 1) return Response.json(price);
    if (calls.length === 2) throw new Error('lost reply');
    return Response.json(receipt, { status: 201 });
  };
  const order = await api.previewDeposit(draft, units, session);
  assert.deepEqual(order.confirmedPricing, terms);
  await assert.rejects(api.createDeposit(order, units, session), err => !api.canRestartDepositCreation(err, false));
  const reply = await api.submitSavedDeposit({ ...order, provider: 'other', proofFileUrl: 'private', outcome: 'SUCCESS',
    confirmedPricing: { ...terms, posted: true } }, { ...session, csrf: 'renewed' });
  assert.equal(reply.status, 'PENDING');
  const [preview, first, retry] = calls;
  assert.equal(preview.url, '/api/v1/fees/preview');
  assert.deepEqual(JSON.parse(preview.body), { context: 'DEPOSIT', feeType: 'DEPOSIT_FEE', sourceCurrency: 'CAD', amount: '100.00' });
  assert.equal(preview.headers['Idempotency-Key'], undefined);
  assert.equal(first.body, retry.body);
  assert.deepEqual(JSON.parse(first.body), { customerId, currency: 'CAD', amount: '100.00', paymentSource: 'MANUAL',
    confirmedPricing: terms, externalBankReference: 'TEST' });
  for (const call of calls) {
    assert.equal(call.headers['X-CSRF-TOKEN'], call === retry ? 'renewed' : session.csrf);
    assert.equal(call.mode, 'same-origin');
    assert.equal(call.credentials, 'same-origin');
    assert.equal(call.redirect, 'error');
    assert.equal(call.cache, 'no-store');
    assert.equal(call.method, 'POST');
    assert.ok(!Object.keys(call.headers).some(k => /user|service|authorization|cookie/i.test(k)));
    if (call !== preview) {
      assert.equal(call.url, '/api/v1/deposits');
      assert.equal(call.headers['Idempotency-Key'], order.key);
    }
  }
});

test('missing grants, corrupted attempts and disabled simulation cannot dispatch', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error(); };
  for (const missing of session.permissions) {
    const limited = { ...session, permissions: session.permissions.filter(code => code !== missing) };
    await assert.rejects(api.previewDeposit(draft, units, limited));
    await assert.rejects(api.submitSavedDeposit(saved, limited));
  }
  await assert.rejects(api.submitSavedDeposit(saved));
  await assert.rejects(manual.previewDeposit({ ...draft, externalBankReference: undefined, paymentSource: 'PROVIDER' }, units, session));
  await assert.rejects(api.previewDeposit({ ...draft, amount: '100.001' }, units, session));
  for (const delta of [{ paymentSource: 'PROVIDER' }, { paymentSource: undefined }, { confirmedPricing: null },
    { userId: '' }, { key: 'short' }, { amount: '99' }, { externalBankReference: 'a'.repeat(121) }]) {
    await assert.rejects(api.submitSavedDeposit({ ...saved, ...delta }, session));
  }
  assert.equal(calls, 0);
});

test('a matching simulated receipt distinguishes refusal, uncertainty, payment and actual posting', async () => {
  const order = { userId: customerId, currency: 'NGN', paymentSource: 'PROVIDER', amount: '5000' };
  globalThis.fetch = async () => Response.json({ ...price, feeCurrency: 'NGN', grossAmount: 5000,
    totalDebitAmount: 5000, feeAmount: 0, netAmount: 5000 });
  const reviewed = await api.previewDeposit(order, units, session);
  assert.equal(reviewed.confirmedPricing.feeAmount, '0');
  for (const [paymentStatus, status] of [['REJECTED','REJECTED'], ['PENDING','PENDING'], ['UNKNOWN','PENDING'],
    ['SUCCESS','VERIFIED'], ['SUCCESS','CREDIT_PENDING'], ['SUCCESS','FAILED_REQUIRES_REVIEW'], ['SUCCESS','COMPLETED']]) {
    const answer = { ...receipt, amount: 5000, currency: 'NGN', paymentSource: 'PROVIDER', instructions: null, simulated: true,
      paymentStatus, status, pricing: { ...reviewed.confirmedPricing, posted: status === 'COMPLETED' } };
    globalThis.fetch = async () => Response.json(answer, { status: 201 });
    assert.equal((await api.createDeposit(reviewed, units, session)).status, status);
    globalThis.fetch = async () => Response.json({ ...answer, pricing: { ...answer.pricing, posted: status !== 'COMPLETED' } }, { status: 201 });
    await assert.rejects(api.submitSavedDeposit(reviewed, session), /incomplete/);
  }
});

test('only a proved price change retires an uncertain key, including after an eligibility refusal', async () => {
  for (const [message, first, replay] of [
    ['Deposit amounts have changed. Preview and confirm the deposit again.', true, true],
    ['An active customer and matching active wallet are required.', true, false],
    ['Provider funding is unavailable. No deposit was created.', true, false],
    ['Conflict', false, false],
  ]) {
    globalThis.fetch = async () => Response.json({ path: '/api/v1/deposits', message, status: 409 }, { status: 409 });
    await assert.rejects(api.submitSavedDeposit(saved, session),
      err => api.canRestartDepositCreation(err, false) === first && api.canRestartDepositCreation(err, true) === replay);
  }
  for (const delta of [{ simulated: true }, { depositReference: 'DEP-' + saved.key }, { createdAt: null }, { paymentSource: undefined },
    { instructions: null }, { amount: '101' }, { pricing: { ...terms, posted: true } }]) {
    globalThis.fetch = async () => Response.json({ ...receipt, ...delta }, { status: 201 });
    await assert.rejects(api.submitSavedDeposit(saved, session), /incomplete/);
  }
});
