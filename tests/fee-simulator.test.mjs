import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { loadApi } from './load-api.mjs';

const { simulateFee, FeeApiError } = await loadApi('fees/api/feesApi');
const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; });
const units = { CAD: 2, NGN: 2 };
const pricing = 'fee.pricing.preview', participant = 'fee.participant.preview';
const admin = { csrf: 'test-only', roles: ['OPERATIONS_ADMIN'], permissions: [pricing, participant] };
const deposit = { type: 'Deposit', currency: 'CAD', amount: '100.00', receiveCurrency: 'NGN', receiveAmount: '500.00' };
const matcher = { ...deposit, type: 'Matcher' };
const rule = { feeConfigId: '20000000-0000-4000-8000-000000000001', feeConfigVersion: 2 };
const funding = { ...rule, feeType: 'DEPOSIT_FEE', feeCurrency: 'CAD', deductionSide: 'SOURCE',
  grossAmount: 100, totalDebitAmount: 100, feeAmount: 1.25, netAmount: 98.75,
  feeCalculationId: '30000000-0000-4000-8000-000000000001', calculatedAt: '2030-01-01T00:01:00Z' };
const exchange = { ...rule, feeCurrency: 'NGN', deductionSource: 'RECEIVE',
  totalSendDebitAmount: 100, feeAmount: 2.5, netReceiveAmount: 497.5 };

/** Exercise the real client with one disposable session and signal per attempt. */
function preview(input, permissions = admin.permissions, signal = new AbortController().signal) {
  return simulateFee(input, units, { ...admin, permissions }, signal);
}

test('each simulation sends only the approved product, a same-origin session and CSRF', async () => {
  for (const [type, key, feeType] of [
    ['Deposit', 'DEPOSIT', 'DEPOSIT_FEE'], ['Withdrawal', 'WITHDRAWAL', 'WITHDRAWAL_FEE'],
    ['Transfer', 'SEND', 'TRANSFER_FEE'], ['Offer creator', 'CREATOR'], ['Matcher', 'MATCHER'],
  ]) {
    let request;
    globalThis.fetch = async (path, init) => {
      request = { path, ...init };
      return Response.json(feeType ? { ...funding, feeType } : exchange);
    };
    const receipt = await preview({ ...deposit, type }, [feeType ? pricing : participant]);
    assert.equal(request.path, feeType ? '/api/v1/fees/preview' : '/api/v1/fees/settlements/participant-preview');
    assert.equal(request.method, 'POST');
    assert.equal(request.mode, 'same-origin');
    assert.equal(request.credentials, 'same-origin');
    assert.equal(request.cache, 'no-store');
    assert.equal(request.redirect, 'error');
    assert.deepEqual([...new Headers(request.headers).keys()], ['accept', 'content-type', 'x-correlation-id', 'x-csrf-token']);
    assert.equal(request.headers['X-CSRF-TOKEN'], admin.csrf);
    assert.deepEqual(JSON.parse(request.body), feeType
      ? { context: key, feeType, amount: '100.00', sourceCurrency: 'CAD' }
      : { role: key, sendCurrency: 'CAD', sendAmount: '100.00', receiveCurrency: 'NGN', receiveAmount: '500.00' });
    assert.deepEqual(receipt, { feeConfigId: rule.feeConfigId, version: '2', debit: '100',
      ...(feeType ? { gross: '100', fee: '1.25', net: '98.75', calculationId: funding.feeCalculationId,
        calculatedAt: funding.calculatedAt } : { gross: '500.00', fee: '2.5', net: '497.5' }) });
  }
});

test('missing authority, invalid precision and equal currencies never reach the network', async () => {
  let attempts = 0;
  globalThis.fetch = async () => { attempts++; };
  await assert.rejects(simulateFee(deposit, units, undefined, new AbortController().signal), { status: 401 });
  await assert.rejects(simulateFee(matcher, units, { ...admin, csrf: '' }, new AbortController().signal), { status: 401 });
  await assert.rejects(preview(deposit, [participant, 'fee.config.preview']), { status: 403 });
  await assert.rejects(preview(matcher, [pricing, 'fee.config.preview']), { status: 403 });
  for (const change of [{ amount: '0' }, { amount: '1e3' }, { amount: '10000000000000' }, { amount: '0.011' },
    { currency: 'USD' }, { receiveCurrency: 'CAD' }, { receiveAmount: '' }, { receiveAmount: '2.001' }]) {
    await assert.rejects(preview({ ...matcher, ...change }), { status: 400 });
  }
  assert.equal(attempts, 0);
});

test('zero requires active rule evidence and exact amounts survive the JSON boundary', async () => {
  const amount = '9999999999999.99';
  const raw = JSON.stringify({ ...funding, feeAmount: 0 }).replaceAll(':100,', ':' + amount + ',')
    .replace(':98.75,', ':' + amount + ',');
  globalThis.fetch = async () => new Response(raw);
  const receipt = await preview({ ...deposit, amount });
  assert.equal(receipt.net, amount);
  assert.equal(receipt.fee, '0');
  globalThis.fetch = async () => new Response(raw.replace('"feeAmount":0', '"feeAmount":1,"feeAmount":0'));
  await assert.rejects(preview({ ...deposit, amount }), FeeApiError);
});

test('never display a mismatched, unpriced, locked or unverifiable breakdown', async () => {
  for (const [input, response, changes] of [
    [deposit, funding, [{ feeType: 'TRANSFER_FEE' }, { totalDebitAmount: 101 }, { netAmount: 98 },
      { feeCalculationId: null }, { calculatedAt: 'today' }, { deductionSide: 'TARGET' }]],
    [matcher, exchange, [{ deductionSource: 'SEND' }, { totalSendDebitAmount: 99 }, { netReceiveAmount: 500 },
      { feeAmount: 2.501, netReceiveAmount: 497.499 }, { feeCalculationId: funding.feeCalculationId }]],
  ]) {
    for (const patch of [...changes, { feeCurrency: 'USD' }, { feeAmount: null },
      { feeConfigId: 'missing' }, { feeConfigVersion: 0 }, { status: 'LOCKED' }]) {
      globalThis.fetch = async () => Response.json({ ...response, ...patch });
      await assert.rejects(preview(input), FeeApiError);
    }
  }
});

test('preserve refusals and never retry a missing price, service error or lost response', async () => {
  let calls = 0;
  for (const [status, code] of [[401, 'UNAUTHORIZED'], [403, 'FORBIDDEN'], [409, 'FEE_CONFIGURATION_UNAVAILABLE'],
    [404, 'FEE_CONFIG_NOT_FOUND'], [503, 'AUTHORIZATION_UNAVAILABLE']]) {
    globalThis.fetch = async () => { calls++; return Response.json({ code }, { status }); };
    await assert.rejects(preview(status === 404 ? matcher : deposit), { status, code });
  }
  globalThis.fetch = async () => { calls++; throw new TypeError('response lost'); };
  await assert.rejects(preview(deposit), { ambiguous: true });
  assert.equal(calls, 6);
});

test('an edited or retired form discards even a successful late response', async () => {
  const controller = new AbortController();
  let resolve, transport;
  globalThis.fetch = (_, init) => new Promise(done => { resolve = done; transport = init.signal; });
  const late = preview(deposit, [pricing], controller.signal);
  controller.abort();
  assert.equal(transport.aborted, true);
  resolve(Response.json(funding));
  await assert.rejects(late, { name: 'AbortError' });
});
