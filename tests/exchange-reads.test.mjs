import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';
import { createServer } from 'vite';

// Use the authenticated build mode. The development rehearsal intentionally targets a different proxy.
const loader = await createServer({ configFile: false, mode: 'fee-history-verification',
  server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true } });
after(() => loader.close());
const original = globalThis.fetch;
afterEach(() => { globalThis.fetch = original; });
const offers = await loader.ssrLoadModule('/src/features/offers/api/offersApi.ts');
const batches = await loader.ssrLoadModule('/src/features/exchanges/api/adminExchangesApi.ts');
const cases = await loader.ssrLoadModule('/src/features/exchanges/api/operationsCasesApi.ts');
const transactions = await loader.ssrLoadModule('/src/features/transactions/api/transactionsApi.ts');
const { loadParticipantFees } = await loader.ssrLoadModule('/src/features/fees/components/ParticipantFees.tsx');
const id = 'abcdefab-0000-4000-8000-000000000001';
const user = 'abcdefab-0000-4000-8000-000000000002';
const amount = '12345678901234.0001';
const available = { role: 'CREATOR', fee: { userId: user, transactionId: id, status: 'SETTLED',
  feeAmount: amount, feeCurrency: 'CAD', deductionSource: 'SEND' } };
const absent = { role: 'MATCHER', fee: { userId: id, transactionId: id, status: 'NOT_AVAILABLE',
  feeAmount: null, feeCurrency: null, deductionSource: null } };

/** Treat every call as untrusted until the exact alias and session-only transport are verified. */
function expectRead(route, response) {
  let called = false;
  globalThis.fetch = async (path, init) => {
    assert.equal(called, false);
    assert.equal(path, '/api/v1/admin/' + route);
    assert.equal(init.method, 'GET');
    assert.equal(init.mode, 'same-origin');
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.redirect, 'error');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.equal(init.body, undefined);
    assert.deepEqual([...new Headers(init.headers).keys()], ['accept', 'x-correlation-id']);
    assert.ok(init.signal instanceof AbortSignal);
    called = true;
    return Response.json(response);
  };
  return () => assert.ok(called, route);
}

test('only the ten signed-in GET aliases are used, with ordered sorts, exact filters and independent audit pages', async () => {
  const page = { page: 1, size: 20, content: [], totalElements: 20, totalPages: 1, first: false, last: true };
  const controller = new AbortController();
  const { signal } = controller;
  const checks = [
    ['offers?page=1&size=20&sort=createdAt%2Cdesc&sort=id%2Casc&status=OPEN&excludeExpired=true',
      () => offers.listOffers({ page: 1, status: 'OPEN', excludeExpired: true }, signal), page],
    ['exchanges/offers/' + id + '/capacity', () => offers.getOfferCapacity({ offerId: id, fromCurrency: 'CAD',
      status: 'OPEN', filledAmount: '0', remainingAmount: amount }, signal), { offerId: id, currency: 'CAD', status: 'OPEN',
      claimedAmount: '0', settledAmount: '0', pendingAmount: '0', remainingAmount: amount, availableAmount: amount }],
    ['exchanges/offers/' + id + '/matches?page=1&size=20', () => offers.listOfferMatches(id, 1, signal), page],
    ['exchanges?status=PENDING&page=1&size=20', () => batches.searchAdminExchanges({ status: 'PENDING', page: 1 }, signal), page],
    ['exchanges/' + id, () => batches.getAdminExchange(id, signal), { batchId: id, userId: user, quoteId: null,
      createdAt: '2026-12-01T15:00:00Z', status: 'PENDING', sourceCurrency: 'NGN', targetCurrency: 'CAD',
      requestedAmount: amount, allocatedAmount: '0', remainingAmount: amount, legs: [] }],
    ['exchange-cases?page=1&size=20&offerId=' + id, () => cases.searchOperationsExchangeCases({ offerId: id, page: 1, size: 20 }, signal),
      { page: 1, size: 20, items: [], hasNext: false }],
    ['transactions?page=1&size=20&sort=createdAt%2Cdesc&userId=' + user,
      () => transactions.searchTransactions({ page: 1, userId: user }, signal), page],
    ['transactions/' + id + '/history', () => transactions.transactionHistory(id, signal), []],
    ['transactions/' + id + '/participant-fees', () => loadParticipantFees(id, signal), [available, absent]],
  ];
  for (const [route, read, reply] of checks) {
    const verify = expectRead(route, reply);
    await read();
    verify();
  }
  const leg = { matchId: id, offerId: id, transactionId: id, matchingStatus: 'REQUIRES_REVIEW',
    operationPhase: 'TRANSACTION_REQUESTED', sourceAmount: amount, targetAmount: '12.00' };
  const verify = expectRead('exchange-cases/' + id + '?auditPage=2&auditSize=10', {
    summary: { ...leg, batchId: id, path: 'MANUAL_BATCH', customerId: user, holdReason: null,
      sourceCurrency: 'NGN', targetCurrency: 'CAD', openedAt: '2026-12-10T10:00:00Z', ageSeconds: 10,
      heldAt: null, dispatchStartedAt: null, recoveryId: null, recoveryStatus: null, recoveryUpdatedAt: null, lastRecordedEvidence: null },
    evidence: { ...leg, settlementOutcome: 'FENCED', eligibleForRecovery: true, fees: [], recovery: null },
    actions: { canInvestigate: true, canRecover: true, available: ['COMPENSATE'], reason: null },
    audit: { page: 2, size: 10, items: [], hasNext: true },
  });
  const detail = await cases.getOperationsExchangeCase(id, { auditPage: 2, auditSize: 10 }, signal);
  verify();
  assert.equal(detail.audit.page, 2);
  assert.equal(detail.evidence.sourceAmount, amount);
  assert.equal(detail.actions.canRecover, false);
  assert.equal(cases.caseAction(detail), null);
  await assert.rejects(cases.submitCaseAction({ item: detail, action: 'COMPENSATE' }), /Refresh case evidence/);
});

test('participant snapshots distinguish missing from zero and reject duplicate or unrelated evidence', async () => {
  const { signal } = new AbortController();
  globalThis.fetch = async () => new Response(JSON.stringify([available, absent]).replace('"' + amount + '"', amount));
  assert.deepEqual(await loadParticipantFees(id, signal), [available, absent]);
  const zero = { ...available, fee: { ...available.fee, feeAmount: '0.0000' } };
  globalThis.fetch = async () => Response.json([zero, absent]);
  assert.equal((await loadParticipantFees(id, signal))[0].fee.feeAmount, '0.0000');
  for (const first of [absent, ...[{ transactionId: user }, { feeAmount: '-1' }, { status: 'NOT_AVAILABLE' }]
    .map(change => ({ ...available, fee: { ...available.fee, ...change } }))]) {
    globalThis.fetch = async () => Response.json([first, absent]);
    await assert.rejects(loadParticipantFees(id, signal), /Invalid participant/);
  }
});

test('invalid selections cannot dispatch and late success cannot repopulate a retired query', async () => {
  let calls = 0;
  const controller = new AbortController();
  globalThis.fetch = async () => { calls++; controller.abort(); return Response.json([]); };
  for (const load of [transactions.transactionHistory, offers.listOfferMatches, cases.getOperationsExchangeCase,
    batches.getAdminExchange, loadParticipantFees]) await assert.rejects(load(id + '/cancel'));
  assert.equal(calls, 0);
  await assert.rejects(transactions.transactionHistory(id, controller.signal), { name: 'AbortError' });
  await assert.rejects(offers.listOffers({}, controller.signal), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('session and upstream failures stay distinct and never return private diagnostics', async () => {
  for (const [status, code] of [[401, 'AUTHENTICATION_REQUIRED'], [403, 'FORBIDDEN'], [503, 'SESSION_UNAVAILABLE'], [504, 'UPSTREAM_TIMEOUT']]) {
    globalThis.fetch = async () => Response.json({ code, message: 'private diagnostic' }, { status });
    await assert.rejects(cases.searchOperationsExchangeCases(), error =>
      error.status === status && error.code === code && !error.message.includes('private diagnostic'));
  }
});
