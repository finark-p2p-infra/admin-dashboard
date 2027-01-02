import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadApi } from './load-api.mjs';

const api = await loadApi('transfers/api/transfersApi');
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const id = '00000000-0000-4000-8000-000000000001';
const item = `{"transferId":"${id}","userId":"${id}","walletId":"${id}","transferReference":"TR-1","status":"FAILED","amount":12345678901234.1234,"fee":1.0000,"totalDebitAmount":12345678901235.1234,"currency":"CAD","payoutMethod":"INTERAC","providerReference":null,"failureCode":"FAILED","failureReason":"Not paid","walletDebitReference":"debit","walletRefundReference":null,"refunded":false,"createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-11-01T00:00:00Z","transferType":"SELF_WITHDRAWAL","payoutMode":"SIMULATED","refundEligible":true,"refundUnavailableReason":null,"refundPending":true}`;

test('transfer list forwards filters and preserves amount and service eligibility', async () => {
  let path;
  globalThis.fetch = async (url) => { path = url; return new Response(`{"content":[${item}],"number":0,"size":20,"totalElements":1,"totalPages":1,"first":true,"last":true}`); };
  const page = await api.searchTransfers({ page: 0, userId: id, status: 'FAILED', transferReference: ' TR-1 ',
    currency: 'CAD', payoutMethod: 'INTERAC' });
  const query = new URL(path, 'http://localhost').searchParams;
  assert.equal(query.get('userId'), id); assert.equal(query.get('transferReference'), 'TR-1');
  assert.equal(query.get('status'), 'FAILED');
  assert.equal(query.get('currency'), 'CAD');
  assert.equal(query.get('payoutMethod'), 'INTERAC');
  assert.equal(page.content[0].status, 'FAILED');
  assert.equal(page.content[0].amount, '12345678901234.1234');
  assert.equal(page.content[0].refundEligible, true);
  assert.equal(page.content[0].refundPending, true);
});

test('transfer filters and responses accept only current service statuses', async () => {
  assert.deepEqual(api.transferStatuses, ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED']);
  for (const status of api.transferStatuses) {
    globalThis.fetch = async () => new Response(item.replace('"status":"FAILED"', `"status":"${status}"`)
      .replace('"refundEligible":true', '"refundEligible":false').replace('"refundPending":true', '"refundPending":false'));
    assert.equal((await api.getTransfer(id)).status, status);
  }
  const retired = item.replace('"status":"FAILED"', '"status":"CANCELLED"');
  globalThis.fetch = async () => new Response(retired);
  await assert.rejects(api.searchTransfers({ page: 0, status: 'CANCELLED' }), /Invalid transfer status/);
  await assert.rejects(api.getTransfer(id), /invalid transfer details/);
  globalThis.fetch = async () => new Response(`{"content":[${retired}],"number":0,"size":20,"totalElements":1,"totalPages":1,"first":true,"last":true}`);
  await assert.rejects(api.searchTransfers({ page: 0 }), /invalid page/);
});

test('detail validates identity and requires explicit refund eligibility', async () => {
  globalThis.fetch = async () => new Response(item);
  assert.equal((await api.getTransfer(id)).payoutMode, 'SIMULATED');
  globalThis.fetch = async () => new Response(item.replace('"refundEligible":true', '"refundEligible":null'));
  await assert.rejects(api.getTransfer(id), /invalid transfer details/);
});

test('a withdrawal retains the gross debit, fee and net instruction across payout and refund states', async () => {
  const pricing = { transferType: 'SELF_WITHDRAWAL', currency: 'CAD', payoutMethod: 'INTERAC',
    grossAmount: '100.00', feeAmount: '1.00', payoutAmount: '99.00' };
  const base = { ...JSON.parse(item), transferType: pricing.transferType, amount: '100.0000', fee: '1.0000',
    totalDebitAmount: '100.0000', pricing, refundPending: false, refundEligible: false, refundUnavailableReason: null };
  const refunded = { ...base, refunded: true, walletRefundReference: 'refund' };
  for (const row of [
    { ...base, status: 'PENDING', failureCode: null, failureReason: null },
    { ...base, status: 'COMPLETED', providerReference: 'paid', failureCode: null, failureReason: null },
    { ...base, refundPending: true, refundEligible: true }, refunded,
  ]) {
    globalThis.fetch = async () => Response.json(row);
    assert.deepEqual(await api.getTransfer(id), row);
  }
  for (const change of [{ pricing: undefined }, { pricing: { ...pricing, payoutAmount: '100' } },
    { refundPending: true }, { status: 'PENDING' }, { walletDebitReference: null }, { walletRefundReference: 'debit' }]) {
    globalThis.fetch = async () => Response.json({ ...refunded, ...change });
    await assert.rejects(api.getTransfer(id), /invalid transfer details.*Reference/);
  }
  const ordinary = { ...base, transferType: 'THIRD_PARTY_TRANSFER', fee: '0.0000',
    pricing: { ...pricing, transferType: 'THIRD_PARTY_TRANSFER', feeAmount: '0', payoutAmount: '100' } };
  globalThis.fetch = async () => Response.json(ordinary);
  assert.equal((await api.getTransfer(id)).pricing.feeAmount, '0');
  const paid = { ...ordinary, fee: '2', pricing: { ...ordinary.pricing, feeAmount: '2', payoutAmount: '98' } };
  for (const state of [{ refundPending: true }, { refunded: true, walletRefundReference: 'credited' }]) {
    globalThis.fetch = async () => Response.json({ ...paid, ...state });
    const result = await api.getTransfer(id);
    assert.equal(result.totalDebitAmount, '100.0000');
    assert.equal(result.pricing.payoutAmount, '98');
  }
  globalThis.fetch = async () => Response.json({ ...ordinary, pricing: { ...ordinary.pricing, feeAmount: null } });
  await assert.rejects(api.getTransfer(id), /invalid transfer details.*Reference/);
});

test('refunds require a reason and report an uncertain result after a single request', async () => {
  let calls = 0, sent;
  globalThis.fetch = async (url, init) => { calls++; sent = { url, init }; return new Response('{"message":"timeout"}', { status: 503 }); };
  await assert.rejects(api.refundTransfer(id, '   '), /reason/);
  await assert.rejects(api.refundTransfer(id, 'x'.repeat(501)), /reason/);
  await assert.rejects(api.refundTransfer(id, ' Investigation complete '), /outcome may be unknown/);
  assert.equal(calls, 1);
  assert.equal(sent.url, `/api/v1/admin/transfers/${id}/refund`);
  assert.equal(sent.init.method, 'POST');
  assert.deepEqual(JSON.parse(sent.init.body), { reason: 'Investigation complete' });
  globalThis.fetch = async () => new Response(null, { status: 204 });
  await api.refundTransfer(id, 'Resume pending refund');
});

test('ProblemDetail uses approved transfer guidance and hides arbitrary diagnostics', async () => {
  const denial = 'Latest payout outcome is unresolved; reconcile it before refunding.';
  for (const [detail, expected] of [[denial, true], ['provider-response-private', false]]) {
    let sent = 0;
    globalThis.fetch = async () => {
      sent++;
      return Response.json({ type: 'about:blank', title: 'Conflict', detail, status: 409 },
        { status: 409, headers: { 'Content-Type': 'application/problem+json', 'X-Correlation-ID': 'transfer-trace' } });
    };
    await assert.rejects(api.refundTransfer(id, 'reviewed'), error => {
      assert.equal(error.message.includes(denial), expected);
      assert.match(error.message, /Reference transfer-trace$/);
      assert.doesNotMatch(error.message, /provider-response-private/);
      return true;
    });
    assert.equal(sent, 1);
  }
});

test('unexpected refund receipts and route failures require manual reconciliation', async () => {
  for (const reply of [
    Response.json({ transferId: id, status: 'COMPLETED' }),
    Response.json({}, { status: 202 }),
    Response.json({ status: 404 }, { status: 404 }),
  ]) {
    let calls = 0;
    globalThis.fetch = async () => { calls++; return reply; };
    await assert.rejects(api.refundTransfer(id, 'checked'), /Refresh the transfer.*Reference /);
    assert.equal(calls, 1);
  }
});

const attemptId = '00000000-0000-4000-8000-000000000002';
const pricing = { currency: 'CAD', transferType: 'THIRD_PARTY_TRANSFER', payoutMethod: 'INTERAC',
  grossAmount: '100.0000', feeAmount: '2.0000', payoutAmount: '98.0000' };
const payout = { provider: 'SIMULATED', attemptId, status: 'UNKNOWN', canCheckStatus: true, reviewRequired: false,
  payoutAmount: pricing.payoutAmount, feeLedgerEntryId: '00000000-0000-4000-8000-000000000003', feeReversalEntryId: null };
const operation = { ...JSON.parse(item), status: 'PROCESSING', transferType: pricing.transferType,
  amount: pricing.grossAmount, fee: pricing.feeAmount, totalDebitAmount: pricing.grossAmount, pricing,
  refundEligible: false, refundPending: false, failureCode: null, failureReason: null, maskedRecipient: 'J***', payout };
const event = { eventId: id, attemptId, transferId: id, providerReference: null, providerEventId: 'opaque-1',
  type: 'SUBMISSION_RESULT', status: 'UNKNOWN', code: 'TIMEOUT', message: 'Outcome unknown.', source: 'PROVIDER',
  providerEventAt: null, recordedAt: '2026-12-20T12:00:03Z', decision: 'UNKNOWN', correlationId: 'trace-1' };

test('empty and final pages succeed while foreign rows, wrong counters and duplicate IDs fail closed', async () => {
  const empty = { content: [], number: 0, size: 20, totalElements: 0, totalPages: 0, first: true, last: true };
  let path;
  globalThis.fetch = async url => { path = url; return Response.json(empty); };
  assert.deepEqual((await api.searchTransfers({ page: 0, transferReference: '  ' })).content, []);
  assert.equal(path, '/api/v1/admin/transfers?page=0&size=20');
  const last = { ...empty, content: [operation], number: 1, totalElements: 21, totalPages: 2, first: false };
  globalThis.fetch = async () => Response.json(last);
  assert.equal((await api.searchTransfers({ page: 1 })).page, 1);
  for (const filter of [{ status: 'FAILED' }, { currency: 'NGN' }, { payoutMethod: 'LOCAL_BANK_TRANSFER' }, { userId: attemptId }]) {
    await assert.rejects(api.searchTransfers({ page: 1, ...filter }), /invalid page/);
  }
  for (const invalid of [{ number: 0 }, { totalPages: 1 }, { totalElements: 20 }, { size: 100 }, { last: false },
    { first: true }, { totalElements: 22, content: [operation, operation] }]) {
    globalThis.fetch = async () => Response.json({ ...last, ...invalid });
    await assert.rejects(api.searchTransfers({ page: 1 }), /invalid page/);
  }
});

test('all three reads use only the browser session, discard late replies and never replay a refusal', async () => {
  const path = '/api/v1/admin/transfers';
  for (const [read, url, response] of [
    [signal => api.searchTransfers({ page: 0 }, signal), path + '?page=0&size=20',
      { content: [], number: 0, size: 20, totalElements: 0, totalPages: 0, first: true, last: true }],
    [signal => api.getTransfer(id, signal), path + '/' + id, operation],
    [signal => api.getPayoutHistory(id, signal), path + '/' + id + '/payout/history', [event]],
  ]) {
    const controller = new AbortController();
    let received;
    globalThis.fetch = async (target, init) => {
      received = { target, ...init };
      controller.abort();
      return Response.json(response);
    };
    await assert.rejects(read(controller.signal), { name: 'AbortError' });
    assert.equal(received.target, url);
    assert.equal(received.method, 'GET');
    assert.equal(received.body, undefined);
    assert.equal(received.signal.aborted, true);
    assert.equal(received.mode, 'same-origin');
    assert.equal(received.credentials, 'same-origin');
    assert.equal(received.cache, 'no-store');
    assert.equal(received.redirect, 'error');
    assert.equal(received.referrerPolicy, 'no-referrer');
    assert.deepEqual([...new Headers(received.headers).keys()], ['accept', 'x-correlation-id']);
    for (const status of [401, 403, 503, 504]) {
      let calls = 0;
      globalThis.fetch = async () => { calls++; return Response.json({ detail: 'private diagnostic' }, { status }); };
      await assert.rejects(read(), error => error.status === status && !error.message.includes('private diagnostic'));
      assert.equal(calls, 1);
    }
  }
});

test('invalid filters and noncanonical path segments never reach the Gateway', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return Response.json([]); };
  for (const filter of [{ page: -1 }, { page: 2147483648 }, { currency: 'CAD&x' }, { payoutMethod: 'UNKNOWN' }]) {
    await assert.rejects(api.searchTransfers({ page: 0, ...filter }), /Invalid/);
  }
  for (const bad of ['ABCDEF00-0000-4000-8000-000000000001', id + '/refund', id + '%2Fcheck']) {
    await assert.rejects(api.getTransfer(bad), /valid transfer ID/);
    await assert.rejects(api.getPayoutHistory(bad), /valid transfer ID/);
  }
  assert.equal(calls, 0);
});

test('only an explicit check resolves the existing attempt, even without a prior provider reference', async () => {
  const calls = [];
  const completed = { ...operation, status: 'COMPLETED', providerReference: 'SIM-PAY-1',
    payout: { ...payout, status: 'SUCCESS', canCheckStatus: false } };
  globalThis.fetch = async (path, init) => {
    calls.push([path, init.method ?? 'GET', init.body]);
    return Response.json(calls.length === 1 ? operation : completed);
  };
  const read = await api.getTransfer(id);
  assert.deepEqual(read, operation);
  assert.deepEqual(await api.checkPayout(read), completed);
  await assert.rejects(api.checkPayout(completed), /Refresh/);
  await assert.rejects(api.checkPayout({ ...operation, payout: { ...payout, reviewRequired: true } }), /Refresh/);
  assert.deepEqual(calls, [
    [`/api/v1/admin/transfers/${id}`, 'GET', undefined],
    [`/api/v1/admin/transfers/${id}/payout/check`, 'POST', undefined],
  ]);
});

test('lost or mismatched check replies never redirect, resend or trigger a refund', async () => {
  for (const reply of [null, { userId: attemptId }, { providerReference: 'unrelated' },
    { payout: { ...payout, provider: 'B' } }, { payout: { ...payout, attemptId: id } },
    { payout: { ...payout, payoutAmount: '97.9999' } }, { transferType: 'SELF_WITHDRAWAL' }]) {
    let calls = 0;
    globalThis.fetch = async () => {
      calls++;
      if (reply === null) throw new Error('sensitive diagnostics');
      return Response.json({ ...operation, providerReference: 'original', ...reply });
    };
    await assert.rejects(api.checkPayout({ ...operation, providerReference: 'original' }), error =>
      /Refresh the transfer.*Reference/.test(error.message) && !error.message.includes('sensitive'));
    assert.equal(calls, 1);
  }
});

test('payout history is read only, keeps receipt order and distinguishes deliveries of one delayed provider event', async () => {
  const history = [
    { ...event, eventId: payout.feeLedgerEntryId, attemptId: null, type: 'DEBIT_CONFIRMED', source: 'WALLET' },
    event, { ...event, eventId: attemptId, providerEventAt: '2026-12-19T23:00:01Z', decision: 'DUPLICATE' },
  ];
  let calls = 0;
  globalThis.fetch = async (path, init) => {
    calls++;
    assert.equal(path, `/api/v1/admin/transfers/${id}/payout/history`);
    assert.equal(init.method ?? 'GET', 'GET');
    assert.equal(init.body, undefined);
    return Response.json(history);
  };
  assert.deepEqual(await api.getPayoutHistory(id), history);
  await assert.rejects(api.getPayoutHistory('../other'), /valid transfer ID/);
  assert.equal(calls, 1);
  for (const body of [[event, event], [{ ...event, transferId: attemptId }], [{ ...event, message: 'line\nbreak' }],
    [{ ...event, recordedAt: 'invalid' }], [{ ...event, correlationId: 'Bearer private' }], {}]) {
    globalThis.fetch = async () => Response.json(body);
    await assert.rejects(api.getPayoutHistory(id), /read payout history.*Reference/);
  }
});

test('no attempt, rejected with a reference, pending refund and reversal stay distinct', async () => {
  const absent = { ...operation, status: 'PENDING', walletDebitReference: null,
    payout: { ...payout, attemptId: null, status: 'NOT_ATTEMPTED', feeLedgerEntryId: null, canCheckStatus: false } };
  const rejected = { ...operation, status: 'FAILED', refundEligible: true, providerReference: 'SIM-PAY-1',
    payout: { ...payout, status: 'REJECTED', canCheckStatus: false } };
  for (const row of [absent, rejected, { ...rejected, refundPending: true }, {
    ...rejected, refunded: true, refundEligible: false, walletRefundReference: 'refund',
    payout: { ...rejected.payout, feeReversalEntryId: id },
  }]) {
    globalThis.fetch = async () => Response.json(row);
    assert.deepEqual(await api.getTransfer(id), row);
    await assert.rejects(api.checkPayout(row), /Refresh/);
  }
  for (const row of [{ ...operation, refundEligible: true }, { ...operation, maskedRecipient: 'private name' },
    { ...rejected, payout: { ...rejected.payout, reviewRequired: true } }, { ...absent, payout }]) {
    globalThis.fetch = async () => Response.json(row);
    await assert.rejects(api.getTransfer(id), /invalid transfer details/);
  }
});
