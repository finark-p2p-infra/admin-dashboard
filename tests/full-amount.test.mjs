import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { assertSameCommand, loadApi } from './load-api.mjs';

const exchanges = await loadApi('exchanges/api/exchangesApi');
const history = await loadApi('exchanges/api/adminExchangesApi');
const withdrawals = await loadApi('transfers/api/withdrawalsApi');
const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; });
const user = '00000000-0000-4000-8000-000000000001';
const offer = '00000000-0000-4000-8000-000000000002';
const id = '00000000-0000-4000-8000-000000000003';
const currencies = { sourceCurrency: 'NGN', targetCurrency: 'CAD' };
const terms = { ...currencies, quoteId: id, principal: 19994.38, proposedCharge: 5.62, totalDebit: 20000,
  netReceipt: 18.97, unspentSourceAmount: 0, roundingEnabled: true, reason: 'ELIGIBLE' };
const held = { status: 'PENDING', holdStatus: 'HELD', collectedAmount: 0, refundedAmount: 0, waivedAmount: 0, sourceCurrency: 'NGN' };
const automatic = { offerId: offer, useRemainingBudget: true };
const choice = { ...currencies, sourceAmount: '20000', offerIds: [offer], selections: [automatic] };
const units = { CAD: 2, NGN: 2 };
const leg = { offerId: offer, rate: 1054, instruction: 'USE_REMAINING_BUDGET', sourceAmount: 19994.38, targetAmount: 18.97,
  customerFee: { role: 'MATCHER', userId: user, feeAmount: 0, feeCurrency: 'CAD', deductionSource: 'RECEIVE',
    feeCalculationId: null, feeConfigId: null, feeConfigVersion: 1, totalSendDebitAmount: 19994.38, netReceiveAmount: 18.97 } };
const quote = { ...currencies, quoteId: id, requestedSourceAmount: 20000, sourceAmount: 19994.38,
  targetAmount: 18.97, unallocatedSourceAmount: 5.62, expiresAt: '2035-01-01T12:00:00Z',
  partialCompletionPossible: false, legs: [leg], quotedTerms: terms };

test('explicit allocation carries the original budget, manual edits remove consent and unverified quotes fail closed', async () => {
  let sent;
  globalThis.fetch = async (_, init) => { sent = JSON.parse(init.body); return Response.json(quote); };
  const result = await exchanges.quoteExchange(user, choice, units);
  assert.deepEqual(sent, { ...currencies, sourceAmount: '20000', selections: [automatic] });
  assert.equal(result.quotedTerms.proposedCharge, '5.62');
  const edit = { offerId: id, sendAmount: '1054.00' };
  assert.deepEqual(exchanges.editAllocation([automatic, { offerId: id, sendAmount: '527' }], edit, result),
    [{ offerId: offer, receiveAmount: '18.97' }, edit]);
  for (const line of [{ receiveAmount: '18.97' }, { sendAmount: '19994.38' }]) {
    const manual = { ...choice, selections: [{ offerId: offer, ...line }] };
    const response = { ...quote, legs: [{ ...leg, instruction: line.sendAmount ? 'SEND' : 'RECEIVE' }] };
    globalThis.fetch = async () => Response.json(response);
    await assert.rejects(exchanges.quoteExchange(user, manual, units), /verify/);
    response.quotedTerms = { ...terms, proposedCharge: 0, totalDebit: 19994.38, unspentSourceAmount: 5.62, reason: 'MANUAL' };
    assert.equal((await exchanges.quoteExchange(user, manual, units)).quotedTerms.unspentSourceAmount, '5.62');
  }
  for (const changes of [{ totalDebit: 19999 }, { quoteId: offer }, { roundingEnabled: false }, { reason: 'DISABLED' }]) {
    globalThis.fetch = async () => Response.json({ ...quote, quotedTerms: { ...terms, ...changes } });
    await assert.rejects(exchanges.quoteExchange(user, choice, units), /verify/);
  }
});

test('matcher fees reduce only the net receipt and changed or contradictory terms cannot be accepted', async () => {
  const fee = { ...leg.customerFee, feeAmount: '0.38', netReceiveAmount: '18.59' };
  const paid = { ...quote, legs: [{ ...leg, customerFee: fee }], quotedTerms: { ...terms, netReceipt: '18.59' } };
  globalThis.fetch = async () => Response.json(paid);
  const reviewed = await exchanges.quoteExchange(user, choice, units);
  assert.equal(reviewed.quotedTerms.netReceipt, '18.59');
  assert.equal(reviewed.quotedTerms.totalDebit, '20000');
  assert.equal(reviewed.quotedTerms.proposedCharge, '5.62');
  for (const change of [{ role: 'CREATOR' }, { feeCurrency: 'NGN' }, { feeAmount: 0.37 }, { netReceiveAmount: 0 },
    { userId: offer }, { deductionSource: 'SEND' }, { totalSendDebitAmount: '19994.76' }]) {
    globalThis.fetch = async () => Response.json({ ...paid, legs: [{ ...leg, customerFee: { ...fee, ...change } }] });
    await assert.rejects(exchanges.quoteExchange(user, choice, units), /invalid quote/);
  }
  globalThis.fetch = async () => Response.json({ ...paid, quotedTerms: terms });
  await assert.rejects(exchanges.quoteExchange(user, choice, units), /verify/);
});

test('full-amount customer confirmation omits maker IDs and verifies the original quote and payment evidence', async () => {
  const receipt = { ...currencies, batchId: offer, status: 'SETTLED', currentOutcome: 'SETTLED', requestCoverage: 'PARTIALLY_SETTLED',
    requestedAmount: 18.97, remainingAmount: 0, allocatedAmount: 18.97, quotedTerms: terms, payment: held,
    amounts: { ...currencies, requestedSourceAmount: 20000, quotedSourceAmount: 19994.38, quotedTargetAmount: 18.97,
      settledTargetAmount: 18.97, settledSourceAmount: 19994.38, unquotedSourceAmount: 5.62, unsettledSourceAmount: 0,
      unfulfilledSourceAmount: 5.62, remainingTargetAmount: 0 },
    legs: [{ matchId: id, offerId: offer, matchedAmount: 18.97, counterAmount: 19994.38, rate: 1054, status: 'SETTLED', transactionId: user }] };
  globalThis.fetch = async () => Response.json(receipt, { status: 201 });
  const value = await exchanges.confirmExchange(user, 'same-key', id);
  assert.equal(history.roundingAction(value), 'COLLECT');
  assert.equal(history.roundingAction({ ...value, currentOutcome: 'PROCESSING' }), null);
  assert.equal(history.roundingAction({ ...value, payment: { ...held, holdStatus: 'RECONCILING' } }), 'COLLECT');
  assert.equal(history.roundingAction({ ...value, payment: { ...held, holdStatus: 'UNCONFIRMED' } }), null);
  assert.equal(history.roundingAction({ ...value, payment: { ...held, status: 'WAIVED' } }), 'RELEASE');
  receipt.payment = { ...held, status: 'COLLECTED', holdStatus: 'CONSUMED', collectedAmount: 5.62 };
  const settled = await exchanges.confirmExchange(user, 'same-key', id);
  assert.equal(settled.payment.collectedAmount, '5.62');
  assert.equal(history.roundingAction(settled), null);
  receipt.quotedTerms = { ...terms, netReceipt: '18.59' };
  assert.equal((await exchanges.confirmExchange(user, 'same-key', id)).quotedTerms.netReceipt, '18.59');
  for (const netReceipt of [0, 19, '18.59234']) {
    receipt.quotedTerms = { ...terms, netReceipt };
    await assert.rejects(exchanges.confirmExchange(user, 'same-key', id), /invalid exchange/);
  }
  receipt.quotedTerms = terms;
  await assert.rejects(exchanges.confirmExchange(user, 'same-key', offer), /invalid exchange/);
  receipt.payment = { ...held, collectedAmount: 5.62 };
  await assert.rejects(exchanges.confirmExchange(user, 'same-key', id), /invalid exchange/);
});

test('rounding sends no financial data and a lost reply is never retried automatically', async () => {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push({ url, init });
    if (sent.length === 1) throw Error('lost');
    return Response.json({ reference: user, pending: true, outcome: 'RECONCILIATION_REQUIRED' }, { status: 202 });
  };
  await assert.rejects(history.resolveRounding(id, 'REFUND'));
  await assert.rejects(history.resolveRounding(id, 'COLLECT'), /Reference/);
  assert.equal(sent.length, 1);
  assert.deepEqual(await history.resolveRounding(id, 'RELEASE'), { reference: user, pending: true });
  assert.deepEqual(sent.map(s => s.url.split('/').at(-1)), ['COLLECT', 'RELEASE']);
  assert.ok(sent.every(s => s.init.method === 'POST' && s.init.body === undefined));
});

test('withdrawal confirms only the exact previewed split, persists the decline selection and reuses its key', async () => {
  for (const [currency, payoutMethod, decline] of [['CAD', 'INTERAC', true], ['NGN', 'LOCAL_BANK_TRANSFER', false]]) {
    const sent = [];
    const draft = { userId: user, walletId: offer, amount: '100.00', currency, decline };
    const pricing = { currency, transferType: 'SELF_WITHDRAWAL', payoutMethod, grossAmount: '100.00', feeAmount: '1', payoutAmount: '99' };
    const price = { currency, pricing, amount: 100, totalDebitAmount: 100, fee: 1 };
    globalThis.fetch = async (url, init) => {
      sent.push({ url, init });
      if (url.endsWith('/fee-preview')) return Response.json(price);
      if (sent.length === 2) throw Error('lost');
      return Response.json({ ...price, payoutMethod, transferId: id, transferReference: 'TR-1', status: decline ? 'FAILED' : 'PROCESSING' },
        { status: 201 });
    };
    const order = await withdrawals.previewPayout(draft, 2);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].url, '/api/v1/transfers/fee-preview');
    await assert.rejects(withdrawals.submitPayout(order), /Reference/);
    const result = await withdrawals.submitPayout(JSON.parse(JSON.stringify(order)));
    assert.equal(result.status, decline ? 'FAILED' : 'PROCESSING');
    assertSameCommand(sent[1], sent[2]);
    const request = JSON.parse(sent[1].init.body);
    assert.equal(request.recipient.recipientName, decline ? 'Test Decline' : 'Test Self');
    assert.equal(request.amount, '100.00');
    assert.deepEqual(request.confirmedPricing, pricing);
    price.pricing = { ...pricing, feeAmount: '2', payoutAmount: '98' };
    await assert.rejects(withdrawals.previewPayout(draft, 2), /verified/);
    price.fee = 2;
    await assert.rejects(withdrawals.submitPayout(order), /incomplete/);
    const stale = { type: 'about:blank', status: 409, detail: 'Withdrawal amounts have changed. Preview and confirm the withdrawal again.' };
    globalThis.fetch = async () => Response.json(stale, { status: 409 });
    await assert.rejects(withdrawals.submitPayout(order), { confirmedRefusal: true });
    stale.detail = 'Idempotency-Key was already used with a different request payload.';
    await assert.rejects(withdrawals.submitPayout(order), { confirmedRefusal: false });
  }
});

test('a third-party transfer debits the confirmed gross once and pays the recipient the reviewed net', async () => {
  for (const [feeAmount, payoutAmount] of [['0', '100'], ['2', '98'], ['0', '100']]) {
    const draft = { transferType: 'THIRD_PARTY_TRANSFER', userId: user, walletId: offer, amount: '100.00', currency: 'CAD', decline: false };
    const pricing = { currency: 'CAD', transferType: draft.transferType, payoutMethod: 'INTERAC', grossAmount: '100.00', feeAmount, payoutAmount };
    const result = { currency: 'CAD', amount: 100, totalDebitAmount: 100, fee: feeAmount, pricing };
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url, init });
      if (url.endsWith('fee-preview')) return Response.json(result);
      if (calls.length === 2) throw Error('lost response');
      return Response.json({ ...result, payoutMethod: 'INTERAC', transferId: id, transferReference: 'TR-2', status: 'COMPLETED' },
        { status: 201 });
    };
    const order = await withdrawals.previewPayout(draft, 2);
    assert.equal(JSON.parse(calls[0].init.body).transferType, draft.transferType);
    assert.equal(order.pricing.payoutAmount, payoutAmount);
    await assert.rejects(withdrawals.submitPayout(order));
    assert.equal((await withdrawals.submitPayout(order)).status, 'COMPLETED');
    assertSameCommand(calls[1], calls[2]);
    const body = JSON.parse(calls[1].init.body);
    assert.deepEqual(body.confirmedPricing, pricing);
    assert.equal(body.amount, '100.00');
    assert.equal(body.recipient.recipientName, 'Test Recipient');
    assert.equal(withdrawals.validPayout({ ...order, transferType: 'SELF_WITHDRAWAL' }), false);
    const stale = { type: 'about:blank', status: 409, detail: 'Transfer amounts have changed. Preview and confirm the transfer again.' };
    globalThis.fetch = async () => Response.json(stale, { status: 409 });
    await assert.rejects(withdrawals.submitPayout(order), { confirmedRefusal: true });
  }
});

test('a lost stale-price response requires an exact replay refusal before a fresh payout preview', async () => {
  for (const [transferType, name] of [['THIRD_PARTY_TRANSFER', 'Transfer'], ['SELF_WITHDRAWAL', 'Withdrawal']]) {
    const draft = { transferType, userId: user, walletId: offer, amount: '100.00', currency: 'CAD', decline: false };
    const stale = { type: 'about:blank', status: 409, instance: '/api/v1/transfers',
      detail: name + ' amounts have changed. Preview and confirm the ' + name.toLowerCase() + ' again.' };
    const calls = [];
    let fee = 1;
    globalThis.fetch = async (url, init) => {
      calls.push({ url, init });
      const pricing = { transferType, currency: 'CAD', payoutMethod: 'INTERAC', grossAmount: 100, feeAmount: fee, payoutAmount: 100 - fee };
      const result = { currency: 'CAD', amount: 100, totalDebitAmount: 100, fee, pricing };
      if (url.endsWith('/fee-preview')) return Response.json(result);
      if (calls.length === 2) throw Error('lost response');
      if (calls.length === 3) return Response.json(stale, { status: 409 });
      return Response.json({ ...result, payoutMethod: 'INTERAC', transferId: id, transferReference: 'TR-2', status: 'COMPLETED' },
        { status: 201 });
    };
    const order = await withdrawals.previewPayout(draft, 2);
    fee = 2;
    await assert.rejects(withdrawals.submitPayout(order), err => !withdrawals.canRestartPayout(err, false));
    await assert.rejects(withdrawals.submitPayout(order), err =>
      withdrawals.canRestartPayout(err, true) && withdrawals.canRestartPayout(err, false));
    assertSameCommand(calls[1], calls[2]);
    const revised = await withdrawals.previewPayout(draft, 2);
    assert.notEqual(revised.key, order.key);
    assert.equal(calls.length, 4);
    assert.equal((await withdrawals.submitPayout(revised)).status, 'COMPLETED');
    assert.equal(calls[4].init.headers['Idempotency-Key'], revised.key);
    assert.equal(JSON.parse(calls[4].init.body).confirmedPricing.payoutAmount, '98');
    for (const [status, body] of [
      [409, { ...stale, detail: 'Idempotency-Key was already used with a different request payload.' }],
      [409, { ...stale, code: 'IDEMPOTENCY_CONFLICT' }], [409, { ...stale, instance: '/another' }],
      [409, { ...stale, status: 400 }], [400, { message: 'Bad request' }],
    ]) {
      globalThis.fetch = async () => Response.json(body, { status });
      await assert.rejects(withdrawals.submitPayout(order), err => !withdrawals.canRestartPayout(err, true));
    }
  }
});
