import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { assertSameCommand, loadApi } from './load-api.mjs';

const api = await loadApi('deposits/api/depositsApi');
const createApi = await loadApi('deposits/api/createDepositApi');
const original = globalThis.fetch;
afterEach(() => {globalThis.fetch = original;});
const id = '00000000-0000-4000-8000-000000000001';
const deposit = `{"depositId":"${id}","userId":"${id}","depositReference":"D1","externalBankReference":null,"proofFileUrl":null,"currency":"CAD","amount":12345678901234.1234,"status":"PENDING","createdAt":"2026-01-01T00:00:00Z"}`;
const paymentId = '00000000-0000-4000-8000-000000000012';
const timestamp = '2026-01-01T00:00:00Z';
const payment = {
  paymentId, provider: 'SIMULATED', providerReference: null, status: 'UNKNOWN', simulated: true,
  confirmedAt: null, reviewRequired: false, canCheckStatus: true, walletCreditReference: 'deposit-credit-' + id,
  walletLedgerReference: null, createdAt: timestamp, updatedAt: timestamp,
};
const providerDeposit = { ...JSON.parse(deposit), amount: '100.00', paymentSource: 'PROVIDER', paymentMethod: 'INTERAC', payment };

test('provider creation preserves source and original price across replay without selecting a provider or outcome', async () => {
  const calls = [];
  const confirmedPricing = { currency: 'CAD', grossAmount: '100.00', feeAmount: '1.00', netAmount: '99.00' };
  const draft = { userId: id, key: 'same-key', currency: 'CAD', amount: '100.00', confirmedPricing, paymentSource: 'PROVIDER',
    provider: 'other', outcome: 'SUCCESS', externalBankReference: 'private', proofFileUrl: 'private' };
  const created = { depositId: id, depositReference: 'D1', paymentSource: 'PROVIDER', status: 'CREDIT_PENDING',
    simulated: true, paymentStatus: 'SUCCESS', currency: 'CAD', amount: '100.00', pricing: { ...confirmedPricing, posted: false } };
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (calls.length === 1) throw new Error('Lost response');
    return Response.json(created, { status: 201 });
  };
  await assert.rejects(createApi.createDeposit(draft, { CAD: 2 }));
  assert.equal((await createApi.submitSavedDeposit(draft)).paymentStatus, 'SUCCESS');
  assertSameCommand(...calls);
  assert.deepEqual(JSON.parse(calls[0].init.body), { currency: 'CAD', amount: '100.00', confirmedPricing, paymentSource: 'PROVIDER' });
  for (const change of [{ paymentSource: 'MANUAL' }, { simulated: false }, { paymentStatus: 'PAID' }, { paymentStatus: 'PENDING' },
    { instructions: { account: 'private' } }]) {
    globalThis.fetch = async () => Response.json({ ...created, ...change }, { status: 201 });
    await assert.rejects(createApi.submitSavedDeposit(draft), /incomplete/);
  }
  assert.equal(createApi.validDepositPrice({ ...draft, paymentSource: 'UNKNOWN' }), false);
});

test('disabled provider prevents fallback and allows edits only after a definitive first refusal', async () => {
  const draft = { userId: id, key: 'same-key', currency: 'CAD', amount: '100', paymentSource: 'PROVIDER' };
  const refusal = { status: 409, path: '/api/v1/deposits', message: 'Provider funding is unavailable. No deposit was created.' };
  for (const [body, definitive] of [[refusal, true], [{ ...refusal, status: 400 }, false],
    [{ ...refusal, errorCode: 'IDEMPOTENCY_CONFLICT' }, false], [{ ...refusal, path: '/wrong' }, false]]) {
    globalThis.fetch = async () => Response.json(body, { status: 409 });
    await assert.rejects(createApi.submitSavedDeposit(draft), error =>
      createApi.canRestartDepositCreation(error, false) === definitive && !createApi.canRestartDepositCreation(error, true));
  }
});

test('history GET keeps repeated deliveries distinct and checks payment ownership without issuing a command', async () => {
  const event = { eventId: id, paymentId, providerEventId: 'evt-1', type: 'NOTIFICATION', status: 'PENDING', code: null,
    message: 'Pending', providerEventAt: null, receivedAt: timestamp, decision: 'RECORDED', correlationId: id };
  const duplicate = { ...event, eventId: paymentId, decision: 'DUPLICATE' };
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push([url, init.method ?? 'GET', init.body]);
    return Response.json(url.endsWith('/history') ? [event, duplicate] : providerDeposit);
  };
  const row = await api.getDeposit(id);
  assert.equal(row.payment.status, 'UNKNOWN');
  assert.deepEqual(await api.getPaymentHistory(id, paymentId), [event, duplicate]);
  assert.deepEqual(requests, [[`/api/v1/admin/deposits/${id}`, 'GET', undefined],
    [`/api/v1/admin/deposits/${id}/payment/history`, 'GET', undefined]]);
  for (const invalid of [[event, event], [{ ...event, paymentId: id }], [{ ...event, receivedAt: 'invalid' }],
    [{ ...event, correlationId: 'private token' }]]) {
    globalThis.fetch = async () => Response.json(invalid);
    await assert.rejects(api.getPaymentHistory(id, paymentId), /history.*Reference/);
  }
});

test('only an explicit unresolved provider check sends the bodyless POST and recognizes separate credit state', async () => {
  const requests = [];
  const confirmed = { ...providerDeposit, status: 'CREDIT_PENDING', recovery: { action: 'RECOVER', reference: null, version: '2' },
    payment: { ...payment, status: 'SUCCESS', providerReference: 'SIM-COL-1', confirmedAt: timestamp, canCheckStatus: false } };
  const disputed = { ...confirmed, payment: { ...confirmed.payment, reviewRequired: true } };
  globalThis.fetch = async (url, init) => {
    requests.push({ url, init });
    return Response.json(confirmed);
  };
  for (const disabled of [{ ...providerDeposit, paymentSource: 'MANUAL' }, confirmed, disputed,
    { ...providerDeposit, payment: { ...payment, reviewRequired: true } },
    { ...providerDeposit, payment: { ...payment, canCheckStatus: false } }]) {
    await assert.rejects(api.checkPayment(disabled), /Refresh/);
  }
  assert.equal(requests.length, 0);
  assert.deepEqual(await api.checkPayment(providerDeposit), confirmed);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, `/api/v1/admin/deposits/${id}/payment/check`);
  assert.equal(requests[0].init.method, 'POST');
  assert.equal(requests[0].init.body, undefined);
  assert.equal(api.canCheckCredit(confirmed), true);
  assert.equal(api.canRecover(confirmed), true);
  assert.equal(api.canRecover(disputed), false);
  assert.equal(api.canCheckCredit(disputed), true);
  for (const change of [{ paymentId: id }, { provider: 'OTHER' }, { walletCreditReference: 'other' },
    { simulated: false }, { confirmedAt: null }]) {
    globalThis.fetch = async () => Response.json({ ...confirmed, payment: { ...confirmed.payment, ...change } });
    await assert.rejects(api.checkPayment(providerDeposit), /Unable to confirm/);
  }
});

test('deposit creation preserves the selected user, exact amount and retry key', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({url, init});
    if (calls.length === 1) throw new Error('lost response');
    return new Response(deposit.replace('12345678901234.1234', '999999999999999.99'), {status: 201});
  };
  const attempt = {userId:id, userLabel:'Test User', key:'same-key', currency:'CAD', amount:'999999999999999.9900'};
  await assert.rejects(createApi.createDeposit(attempt, {CAD: 2}));
  assert.equal((await createApi.submitSavedDeposit(attempt)).depositId, id);
  assertSameCommand(calls[0], calls[1]);
  assert.equal(calls[0].init.headers['X-User-ID'], id);
  assert.equal(JSON.parse(calls[0].init.body).amount, attempt.amount);
});

test('only a saved deposit can replay historical precision and it needs a matching receipt', async () => {
  const attempt = {userId:id, userLabel:'Test User', key:'old-key', currency:'CAD', amount:'12345678901234.1234'};
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({url, init});
    return new Response(calls.length === 1 ? deposit.replace('.1234', '.1200') : deposit, {status:201});
  };
  await assert.rejects(createApi.createDeposit(attempt, {CAD:2}), /2 decimal places/);
  await assert.rejects(createApi.createDeposit({...attempt, amount:'0.01'}, {}), /unavailable/);
  assert.equal(calls.length, 0);
  await assert.rejects(createApi.submitSavedDeposit(attempt), /Reference/);
  assert.equal((await createApi.submitSavedDeposit(attempt)).amount, attempt.amount);
  assertSameCommand(...calls);
});

test('all three reads use only the same-origin session, preserve filters and discard late responses', async () => {
  const list = '/api/v1/admin/deposits';
  const empty = { content: [], page: 2, size: 20, totalElements: 40 };
  for (const [url, body, read] of [
    [list + '?status=CREDIT_PENDING&page=2&size=20', empty, signal => api.listDeposits('CREDIT_PENDING', 2, signal)],
    [list + '/' + id, providerDeposit, signal => api.getDeposit(id, signal)],
    [list + '/' + id + '/payment/history', [], signal => api.getPaymentHistory(id, paymentId, signal)],
  ]) {
    const controller = new AbortController();
    let count = 0;
    globalThis.fetch = async (path, init) => {
      assert.equal(path, url);
      assert.equal(init.method, 'GET');
      assert.equal(init.mode, 'same-origin');
      assert.equal(init.credentials, 'same-origin');
      assert.equal(init.redirect, 'error');
      assert.equal(init.cache, 'no-store');
      assert.equal(init.referrerPolicy, 'no-referrer');
      assert.equal(init.body, undefined);
      assert.deepEqual([...new Headers(init.headers).keys()], ['accept', 'x-correlation-id']);
      if (++count === 2) controller.abort();
      assert.equal(init.signal.aborted, count === 2);
      return Response.json(body);
    };
    assert.deepEqual(await read(controller.signal), body);
    await assert.rejects(read(controller.signal), { name: 'AbortError' });
    await assert.rejects(read(controller.signal), { name: 'AbortError' });
    assert.equal(count, 2);
  }
});

test('reject malformed paths and unrelated queue records, without treating an outage as empty data', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; throw new Error('Unexpected request'); };
  for (const invalid of ['1-2-3-4-5', 'ABCDEF01-0000-4000-8000-000000000001', id + '/approve', id + '?extra']) {
    await assert.rejects(api.getDeposit(invalid));
    await assert.rejects(api.getPaymentHistory(invalid, paymentId));
  }
  await assert.rejects(api.listDeposits('ANY', 0));
  await assert.rejects(api.listDeposits('PENDING', -1));
  assert.equal(calls, 0);
  const page = { content: [providerDeposit], page: 0, size: 20, totalElements: 1 };
  for (const change of [{ page: null }, { page: 1 }, { size: 19 }, { totalElements: 0 },
    { content: [providerDeposit, providerDeposit], totalElements: 2 }, { content: [{ ...providerDeposit, status: 'COMPLETED' }] }]) {
    globalThis.fetch = async () => Response.json({ ...page, ...change });
    await assert.rejects(api.listDeposits('PENDING', 0), /invalid/);
  }
  for (const [status, code] of [[401, 'UNAUTHORIZED'], [403, 'FORBIDDEN'], [503, 'SESSION_UNAVAILABLE'],
    [503, 'UPSTREAM_UNAVAILABLE'], [504, 'UPSTREAM_TIMEOUT']]) {
    globalThis.fetch = async () => Response.json({ code, message: 'private provider evidence' }, { status });
    await assert.rejects(api.listDeposits('PENDING', 0), error => error instanceof api.DepositApiError
      && error.status === status && error.code === code && !error.message.includes('private'));
  }
});

test('deposit search and detail preserve amounts and validate identity', async () => {
  globalThis.fetch = async url => new Response(url.includes('?') ? `{"content":[${deposit}],"page":0,"size":20,"totalElements":1}` : deposit);
  assert.equal((await api.listDeposits('PENDING', 0)).content[0].amount, '12345678901234.1234');
  const historical = await api.getDeposit(id);
  assert.equal(historical.depositId, id);
  assert.equal(historical.pricing, undefined);
  await assert.rejects(api.getDeposit('bad'), /valid deposit ID/);
});

test('gross deposit and net credit preserve explicit zero and only confirm posted credits', async () => {
  const base = { ...JSON.parse(deposit), amount: '100.0000', status: 'COMPLETED' };
  const price = { currency: 'CAD', grossAmount: '100', feeAmount: '1.0000', netAmount: '99.0000', posted: true };
  for (const pricing of [price, { ...price, posted: false }, { ...price, feeAmount: '0', netAmount: '100' }]) {
    const row = { ...base, status: pricing.posted ? 'COMPLETED' : 'CREDIT_PENDING', pricing };
    globalThis.fetch = async url => Response.json(url.includes('?') ? { content: [row], page: 0, size: 20, totalElements: 1 } : row);
    assert.deepEqual((await api.getDeposit(id)).pricing, pricing);
    assert.deepEqual((await api.listDeposits(row.status, 0)).content[0].pricing, pricing);
  }
  for (const change of [{ posted: false }, { netAmount: '99.0001' }, { feeAmount: null }, { currency: 'NGN' }]) {
    globalThis.fetch = async () => Response.json({ ...base, pricing: { ...price, ...change } });
    await assert.rejects(api.getDeposit(id), /invalid deposit details.*Reference/);
  }
});

test('approval retry uses identical action identity and payload', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {calls.push({url, init}); if (calls.length === 1) throw new Error('lost'); return new Response(`{"depositId":"${id}","status":"CREDIT_PENDING"}`);};
  const attempt = {depositId:id, action:'approve', key:'same-key', body:{confirmedAmount:'100.0000', adminNote:'checked'}};
  await assert.rejects(api.actOnDeposit(attempt)); assert.equal(await api.actOnDeposit(attempt), 'CREDIT_PENDING');
  assertSameCommand(calls[0], calls[1]); assert.equal(calls[0].init.headers['Idempotency-Key'], 'same-key');
});
test('manual checks use only the admin evidence route without submitting another approval or payment', async () => {
  const calls = [];
  const statuses = ['CREDIT_PENDING', 'COMPLETED', 'FAILED_REQUIRES_REVIEW'];
  globalThis.fetch = async (url, init) => {
    calls.push({url, init});
    if (calls.length === 1) throw new Error('lost reply');
    return Response.json({depositId: id, status: statuses[calls.length - 2]});
  };
  const check = {depositId: id, action: 'check-credit'};
  await assert.rejects(api.actOnDeposit(check), /Unable to reach Deposit.*Reference [a-f0-9-]{36}/);
  assert.equal(calls.length, 1);
  for (const status of statuses) assert.equal(await api.actOnDeposit(check), status);
  for (const { url, init } of calls) {
    assert.equal(url, `/api/v1/admin/deposits/${id}/wallet-credit/retry`);
    assert.equal(init.method, 'POST');
    assert.equal(init.body, undefined);
    assert.equal(init.redirect, 'error');
    assert.deepEqual(Object.keys(init.headers), ['X-Correlation-ID']);
  }
});
test('foreign or unexpected status responses cannot confirm the selected credit', async () => {
  for (const value of [{depositId: 'other', status: 'COMPLETED'}, {depositId: id, status: 'REJECTED'},
    {depositId: id, status: 'UNKNOWN'}, {depositId: id}]) {
    globalThis.fetch = async () => Response.json(value);
    await assert.rejects(api.actOnDeposit({depositId: id, action: 'check-credit'}), /invalid action result/);
  }
});
test('ambiguous failures preserve recovery even after a later rejection', () => {
  const mismatch = new api.DepositApiError('Confirmed amount does not match deposit amount', 409);
  // Display text alone does not carry the original Deposit evidence.
  assert.equal(api.isDefinitiveFirstRejection(mismatch, false), false);
  assert.equal(api.isDefinitiveFirstRejection(mismatch, true), false);
  assert.equal(api.isDefinitiveFirstRejection(new api.DepositApiError('conflict', 409), false), false);
  for (const code of [408, 429, 500]) assert.equal(api.isDefinitiveFirstRejection(new api.DepositApiError('failure', code), false), false);
  assert.equal(api.isDefinitiveFirstRejection(new api.DepositApiError('bad request', 400), false), true);
});

const recoveryId = '00000000-0000-4000-8000-000000000003';
const customer = '00000000-0000-4000-8000-000000000002';
const pending = { ...JSON.parse(deposit), userId: customer, amount: '12345678901234.1234',
  status: 'CREDIT_PENDING', recovery: { action: 'RECOVER', reference: null, version: '601' } };
const completed = { depositId: id, status: 'COMPLETED', outcome: 'COMPLETED', correlationId: id,
  ledgerEntryId: id, recoveryId };

test('explicit recovery and resume send only the original terms, confirmation and durable reference', async () => {
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url, init });
    if (requests.length === 1) throw new Error('sensitive upstream details');
    return Response.json(completed);
  };
  await assert.rejects(api.recoverDeposit(pending, '  Verified  ', true), /Reference [0-9a-f-]{36}/);
  assert.equal(requests.length, 1);
  const resumed = { ...pending, recovery: { action: 'RESUME', reference: recoveryId, version: '603' } };
  assert.equal((await api.recoverDeposit(resumed, 'Verified', true)).outcome, 'COMPLETED');
  assert.equal(requests.length, 2);
  for (const [index, {url, init}] of requests.entries()) {
    assert.equal(url, '/api/v1/admin/deposits/' + id + '/wallet-credit/recover');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers['Idempotency-Key'], undefined);
    assert.match(init.headers['X-Correlation-ID'], /^[0-9a-f-]{36}$/);
    assert.deepEqual(JSON.parse(init.body), { userId: customer, currency: 'CAD', confirmedAmount: pending.amount,
      version: index ? '603' : '601', recoveryId: index ? recoveryId : null, reason: 'Verified',
      confirmation: 'PAYMENT_RECEIVED_AND_NOT_REVERSED' });
  }
});

test('recovery requires server eligibility, valid identity and reason plus an explicit confirmation', async () => {
  let writes = 0;
  globalThis.fetch = async () => { writes++; return Response.json(completed); };
  for (const reason of ['', '   ', 'a\nb', 'X'.repeat(251)]) await assert.rejects(api.recoverDeposit(pending, reason, true));
  await assert.rejects(api.recoverDeposit(pending, 'verified', false));
  for (const override of [{ status: 'REJECTED' }, { status: 'COMPLETED' }, { recovery: null },
    { recovery: { ...pending.recovery, version: 'x' } }, ...['NONE', 'WAIT', 'RESUME', 'OTHER'].map(action =>
      ({ recovery: { ...pending.recovery, action } }))]) {
    await assert.rejects(api.recoverDeposit({ ...pending, ...override }, 'verified', true));
  }
  assert.equal(writes, 0);
  const refused = { ...pending, status: 'FAILED_REQUIRES_REVIEW' };
  assert.equal((await api.recoverDeposit(refused, 'wallet corrected', true)).outcome, 'COMPLETED');
});

test('inconsistent outcomes never confirm a credit and failures retain a safe trace reference', async () => {
  const send = () => api.recoverDeposit({ ...pending, recovery: { ...pending.recovery, reference: recoveryId } }, 'verified', true);
  for (const changes of [{ depositId: customer }, { recoveryId: customer }, { ledgerEntryId: null },
    { status: 'CREDIT_PENDING' }, { correlationId: 'unsafe data' }]) {
    globalThis.fetch = async () => Response.json({ ...completed, ...changes });
    await assert.rejects(send(), /unconfirmed.*Reference/);
  }
  for (const [outcome, status] of [['RECOVERY_PENDING', 'CREDIT_PENDING'], ['CONFLICT', 'CREDIT_PENDING'],
    ['REQUIRES_REVIEW', 'FAILED_REQUIRES_REVIEW']]) {
    globalThis.fetch = async () => Response.json({ ...completed, status, outcome, ledgerEntryId: null });
    assert.equal((await send()).outcome, outcome);
  }
  for (const status of [400, 403, 409, 503]) {
    globalThis.fetch = async () => new Response('private upstream details', { status, headers: { 'X-Correlation-ID': id } });
    await assert.rejects(send(), error => error.message.endsWith('Reference ' + id) && !error.message.includes('private'));
  }
});

test('receipt checks cover late original credits after a declined recovery only with service evidence', () => {
  const declined = { ...pending, status: 'FAILED_REQUIRES_REVIEW' };
  assert.equal(api.canCheckCredit(pending), true);
  assert.equal(api.canCheckCredit(declined), false);
  assert.equal(api.canCheckCredit({ ...declined, recovery: null }), false);
  const recovery = { ...pending.recovery, reference: recoveryId };
  assert.equal(api.canCheckCredit({ ...declined, recovery }), true);
  assert.equal(api.canCheckCredit({ ...declined, recovery: { ...recovery, action: 'NONE' } }), false);
  assert.equal(api.canCheckCredit({ ...declined, recovery, status: 'COMPLETED' }), false);
});

test('only a validated first amount mismatch clears a review attempt, independent of the displayed trace', async () => {
  const command = { depositId: id, action: 'approve', key: 'private-key', body: { confirmedAmount: '100' } };
  const mismatch = 'Confirmed amount does not match deposit amount';
  for (const [status, body, definitive] of [
    [409, { status: 409, message: mismatch }, true],
    [409, { status: 400, message: mismatch }, false], [409, { status: 409, detail: mismatch }, false],
    [409, { errorCode: 'CONFLICT', message: mismatch }, false],
    [404, { status: 404, message: 'private-key' }, false],
    [500, { message: 'private-key' }, false],
    [400, null, false],
  ]) {
    let reference;
    globalThis.fetch = async (_, init) => {
      reference = init.headers['X-Correlation-ID'];
      return Response.json(body, { status, headers: { 'X-Correlation-ID': 'private-key' } });
    };
    await assert.rejects(api.actOnDeposit(command), error => {
      assert.equal(api.isDefinitiveFirstRejection(error, false), definitive);
      assert.equal(api.isDefinitiveFirstRejection(error, true), false);
      assert.ok(error.message.endsWith('Reference ' + reference));
      assert.doesNotMatch(error.message, /private-key/);
      return true;
    });
  }
});

test('priced deposit confirms the reviewed split and replays it without a fresh preview', async () => {
  const calls = [];
  const preview = { feeType: 'DEPOSIT_FEE', feeConfigId: id, feeConfigVersion: 3, feeCurrency: 'CAD',
    deductionSide: 'SOURCE', grossAmount: 100, totalDebitAmount: 100, feeAmount: 1, netAmount: 99 };
  const priced = { depositId: id, depositReference: 'D1', status: 'PENDING', currency: 'CAD', amount: 100,
    pricing: { currency: 'CAD', grossAmount: 100, feeAmount: 1, netAmount: 99, posted: false } };
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (url === '/api/v1/fees/preview') return Response.json(preview);
    if (calls.length === 2) throw Error('lost');
    return Response.json(priced, { status: 201 });
  };
  const draft = { userId: id, userLabel: 'User', currency: 'CAD', amount: '100.00' };
  const review = await createApi.previewDeposit(draft, { CAD: 2 });
  assert.equal(calls.length, 1);
  assert.deepEqual(JSON.parse(calls[0].init.body), { context: 'DEPOSIT', feeType: 'DEPOSIT_FEE', sourceCurrency: 'CAD', amount: '100.00' });
  assert.deepEqual(review.confirmedPricing, { currency: 'CAD', grossAmount: '100', feeAmount: '1', netAmount: '99' });
  await assert.rejects(createApi.createDeposit(review, { CAD: 2 }));
  assert.equal((await createApi.submitSavedDeposit(review)).pricing.netAmount, '99');
  assertSameCommand(calls[1], calls[2]);
  assert.deepEqual(JSON.parse(calls[1].init.body).confirmedPricing, review.confirmedPricing);
  for (const pricing of [null, { ...priced.pricing, feeAmount: 2, netAmount: 98 }]) {
    globalThis.fetch = async () => Response.json({ ...priced, pricing }, { status: 201 });
    await assert.rejects(createApi.submitSavedDeposit(review), /incomplete/);
  }
});

test('a lost deposit refusal allows a fresh paid review only after the exact same-key refusal', async () => {
  const stale = { path: '/api/v1/deposits', status: 409, message: 'Deposit amounts have changed. Preview and confirm the deposit again.' };
  const draft = { userId: id, userLabel: 'User', currency: 'CAD', amount: '100.00' };
  const units = { CAD: 2 };
  const calls = [];
  let fee = 1;
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (url === '/api/v1/fees/preview') return Response.json({ feeType: 'DEPOSIT_FEE', feeConfigId: id,
      feeConfigVersion: fee, feeCurrency: 'CAD', deductionSide: 'SOURCE', grossAmount: 100,
      totalDebitAmount: 100, feeAmount: fee, netAmount: 100 - fee });
    if (calls.length === 2) throw Error('lost response');
    if (calls.length === 3) return Response.json(stale, { status: 409 });
    return Response.json({ depositId: id, depositReference: 'D1', status: 'PENDING', currency: 'CAD', amount: 100,
      pricing: { currency: 'CAD', grossAmount: 100, feeAmount: 2, netAmount: 98, posted: false } }, { status: 201 });
  };
  const order = await createApi.previewDeposit(draft, units);
  fee = 2;
  await assert.rejects(createApi.createDeposit(order, units), err => !createApi.canRestartDepositCreation(err, false));
  await assert.rejects(createApi.submitSavedDeposit(order), err =>
    createApi.canRestartDepositCreation(err, true) && createApi.canRestartDepositCreation(err, false));
  assertSameCommand(calls[1], calls[2]);
  const revised = await createApi.previewDeposit(draft, units);
  assert.notEqual(order.key, revised.key);
  assert.equal(calls.length, 4);
  assert.equal((await createApi.createDeposit(revised, units)).pricing.netAmount, '98');
  assert.equal(calls[4].init.headers['Idempotency-Key'], revised.key);
  assert.deepEqual(JSON.parse(calls[4].init.body).confirmedPricing,
    { currency: 'CAD', grossAmount: '100', feeAmount: '2', netAmount: '98' });

  // A saved instruction without pricing can only replay its original payload, never supply a new price on that key.
  const saved = { ...draft, key: id };
  for (const [status, body, restart] of [
    [409, stale, true], [409, { ...stale, code: 'IDEMPOTENCY_CONFLICT' }, false],
    [409, { ...stale, path: '/api/v1/admin/deposits' }, false], [409, { ...stale, message: 'Conflict' }, false],
    [409, { ...stale, status: 400 }, false], [400, { message: 'Bad request' }, false],
  ]) {
    globalThis.fetch = async (_, init) => {
      assert.equal(init.headers['Idempotency-Key'], saved.key);
      assert.equal('confirmedPricing' in JSON.parse(init.body), false);
      return Response.json(body, { status });
    };
    await assert.rejects(createApi.submitSavedDeposit(saved), err => createApi.canRestartDepositCreation(err, true) === restart);
  }
});
