import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const loader = await createServer({
  configFile: false, server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
});
after(() => loader.close());
const api = await loader.ssrLoadModule('/src/features/exchanges/api/adminExchangesApi.ts');
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const id = '00000000-0000-4000-8000-000000000001';
const user = '00000000-0000-4000-8000-000000000002';
const row = `{"batchId":"${id}","userId":"${user}","quoteId":null,"createdAt":"2026-11-27T12:00:00Z","status":"PENDING","sourceCurrency":"NGN","targetCurrency":"CAD","requestedAmount":12345678901234.1234,"allocatedAmount":0,"remainingAmount":12345678901234.1234,"requestedSourceAmount":null,"quotedSourceAmount":null,"unallocatedSourceAmount":null,"quotedTargetAmount":null}`;

test('search forwards filters and retains exact amounts and pagination', async () => {
  let path;
  globalThis.fetch = async (url) => { path = url; return new Response(`{"content":[${row}],"page":1,"size":10,"totalElements":11,"totalPages":2}`); };
  const page = await api.searchAdminExchanges({ userId: user, status: 'PENDING', page: 1, size: 10 });
  const url = new URL(path, 'http://localhost');
  assert.equal(url.pathname, '/internal/admin/exchanges');
  assert.equal(url.searchParams.get('userId'), user);
  assert.equal(url.searchParams.get('status'), 'PENDING');
  assert.equal(page.content[0].requestedAmount, '12345678901234.1234');
  assert.equal(page.totalElements, 11);
});

test('legacy exchange detail uses a read-only request', async () => {
  globalThis.fetch = async (url, init) => {
    assert.equal(url, `/internal/admin/exchanges/${id}`);
    assert.equal(init.method, 'GET');
    return new Response(row.replace(/}$/, ',"legs":[]}'));
  };
  assert.equal((await api.getAdminExchange(id)).batchId, id);
});

test('history searches by current resolution and preserves recorded execution', async () => {
  for (const resolution of ['FUNDS_RETURNED', 'NO_FUNDS_RESERVED', 'RECOVERY_PENDING', 'MIXED_RECOVERY', 'SETTLEMENT_VERIFIED']) {
    const status = resolution === 'SETTLEMENT_VERIFIED' ? 'SETTLED' : 'REQUIRES_REVIEW';
    globalThis.fetch = async (url, init) => {
      assert.equal(init.method, 'GET');
      assert.equal(new URL(url, 'http://localhost').searchParams.get('status'), resolution);
      return Response.json({ content: [{ ...JSON.parse(row), status, resolution }], page: 0, size: 20, totalElements: 1, totalPages: 1 });
    };
    const [summary] = (await api.searchAdminExchanges({ status: resolution })).content;
    assert.equal(summary.status, status);
    assert.equal(summary.resolution, resolution);
  }
});

/** Serve the same batch as both a search hit and a detail response until fetch is restored. */
function mockHistory(batch) {
  globalThis.fetch = async url => Response.json(url.endsWith(id) ? { ...batch, legs: [] }
    : { content: [batch], page: 0, size: 20, totalElements: 1, totalPages: 1 });
}

test('history separates the proposed rounding charge, hold, waiver, collection and confirmed refund', async () => {
  const quoteId = '00000000-0000-4000-8000-000000000003';
  const currencies = { sourceCurrency: 'NGN', targetCurrency: 'CAD' };
  const quotedTerms = { ...currencies, quoteId, principal: '19994.38', proposedCharge: '5.62', totalDebit: '20000.00',
    netReceipt: '18.97', unspentSourceAmount: '0.00', roundingEnabled: true, reason: 'ELIGIBLE' };
  const amounts = { ...currencies, requestedSourceAmount: '20000.0000', quotedSourceAmount: '19994.3800',
    quotedTargetAmount: '18.9700', settledSourceAmount: '19994.3800', settledTargetAmount: '18.9700',
    unquotedSourceAmount: '5.6200', unsettledSourceAmount: '0', unfulfilledSourceAmount: '5.6200', remainingTargetAmount: '0' };
  const batch = { ...JSON.parse(row), quoteId, requestedAmount: '18.97', allocatedAmount: '18.97', remainingAmount: '0',
    requestedSourceAmount: '20000', quotedSourceAmount: '19994.38', quotedTargetAmount: '18.97', unallocatedSourceAmount: '5.62',
    status: 'SETTLED', currentOutcome: 'SETTLED', requestCoverage: 'PARTIALLY_SETTLED', amounts, quotedTerms };
  const held = { sourceCurrency: 'NGN', status: 'PENDING', holdStatus: 'HELD', collectedAmount: '0', refundedAmount: '0', waivedAmount: '0' };
  const collected = { ...held, status: 'COLLECTED', holdStatus: 'CONSUMED', collectedAmount: '5.62' };
  const refunded = { ...collected, status: 'REFUNDED', refundedAmount: '5.62' };
  for (const payment of [held, collected, { ...collected, status: 'REFUND_PENDING' }, refunded]) {
    mockHistory({ ...batch, payment });
    assert.deepEqual((await api.searchAdminExchanges()).content[0].payment, payment);
    const detail = await api.getAdminExchange(id);
    assert.deepEqual(detail.quotedTerms, quotedTerms);
    assert.deepEqual(detail.payment, payment);
  }
  const waived = { ...held, status: 'WAIVED', waivedAmount: '5.62' };
  mockHistory({ ...batch, status: 'UNMATCHED', currentOutcome: 'UNMATCHED', requestCoverage: 'UNMATCHED',
    allocatedAmount: '0', remainingAmount: '18.97', payment: waived, amounts: { ...amounts, settledSourceAmount: '0',
      settledTargetAmount: '0', unsettledSourceAmount: '19994.38', unfulfilledSourceAmount: '20000', remainingTargetAmount: '18.97' } });
  assert.deepEqual((await api.getAdminExchange(id)).payment, waived);

  mockHistory({ ...batch, quotedTerms: { ...quotedTerms, reason: 'DISABLED', roundingEnabled: false,
    proposedCharge: '0', totalDebit: '19994.38', unspentSourceAmount: '5.62' },
    payment: { ...held, status: 'NO_CHARGE', holdStatus: null } });
  const disabled = await api.getAdminExchange(id);
  assert.equal(disabled.payment.status, 'NO_CHARGE');
  assert.equal(disabled.quotedTerms.unspentSourceAmount, '5.62');

  for (const payment of [null, { ...held, collectedAmount: '5.62' }, { ...refunded, refundedAmount: '5.61' },
    { ...collected, sourceCurrency: 'CAD' }, { ...collected, collectedAmount: '5.6201' }]) {
    mockHistory({ ...batch, payment });
    await assert.rejects(api.getAdminExchange(id), /invalid exchange details.*Reference/);
  }
});

test('closed queues retain settlement, resolution and exact amounts in both history responses', async () => {
  for (const [settlementStatus, resolution, status, allocatedAmount, remainingAmount] of [
    ['UNMATCHED', 'FUNDS_RETURNED', 'PENDING', '0.0000', '30.0000'],
    ['PENDING', 'RECOVERY_PENDING', 'REQUIRES_REVIEW', '10.0000', '20.0000'],
    ['PARTIALLY_SETTLED', 'PARTIALLY_SETTLED', 'REQUIRES_REVIEW', '10.0000', '20.0000'],
    ['SETTLED', 'SETTLEMENT_VERIFIED', 'SETTLED', '30.0000', '0.0000'],
  ]) {
    const batch = { ...JSON.parse(row), requestedAmount: '30.0000', allocatedAmount, remainingAmount,
      status, resolution, settlementStatus };
    mockHistory(batch);
    assert.deepEqual((await api.searchAdminExchanges()).content, [batch]);
    assert.deepEqual(await api.getAdminExchange(id), { ...batch, legs: [] });
  }
});

test('history rejects unsupported settlement values including execution and recovery codes', async () => {
  for (const settlementStatus of [null, 'REQUIRES_REVIEW', 'FUNDS_RETURNED', 'UNKNOWN']) {
    mockHistory({ ...JSON.parse(row), settlementStatus });
    await assert.rejects(api.searchAdminExchanges(), /invalid exchange list/);
    await assert.rejects(api.getAdminExchange(id), /invalid exchange details/);
  }
});

test('detail keeps leg decisions separate and rejects unknown or batch-only outcomes', async () => {
  const leg = { matchId: id, offerId: id, creatorUserId: user, status: 'REQUIRES_REVIEW',
    matchedAmount: '10.0000', counterAmount: '10000.0000', rate: '1000.00', transactionId: null };
  const batch = { ...JSON.parse(row), status: 'REQUIRES_REVIEW', resolution: 'REQUIRES_REVIEW',
    legs: [{ ...leg, resolution: 'FUNDS_RETURNED' }, { ...leg, matchId: user, resolution: null }] };
  globalThis.fetch = async () => Response.json(batch);
  const detail = await api.getAdminExchange(id);
  assert.deepEqual(detail.legs, batch.legs);
  for (const invalid of [{ ...batch, resolution: 'UNKNOWN' }, { ...batch, resolution: null },
    { ...batch, legs: [{ ...leg, resolution: 'MIXED_RECOVERY' }] }]) {
    globalThis.fetch = async () => Response.json(invalid);
    await assert.rejects(api.getAdminExchange(id), /invalid exchange details/);
  }
});

test('only verified settlement legs accept an audited prior state', async () => {
  const leg = { matchId: id, offerId: id, creatorUserId: user, status: 'SETTLED', resolution: 'SETTLEMENT_VERIFIED',
    matchedAmount: '10.0000', counterAmount: '10000.0000', rate: '1000.00', transactionId: id };
  const batch = { ...JSON.parse(row), status: 'SETTLED', resolution: 'SETTLEMENT_VERIFIED' };
  for (const beforeReconciliation of [undefined, null, 'REQUIRES_REVIEW', 'DISPATCH_PENDING']) {
    globalThis.fetch = async () => Response.json({ ...batch, legs: [{ ...leg, beforeReconciliation }] });
    assert.equal((await api.getAdminExchange(id)).legs[0].beforeReconciliation, beforeReconciliation);
  }
  for (const invalid of [{ ...leg, beforeReconciliation: 'UNKNOWN' },
    { ...leg, resolution: null, beforeReconciliation: 'DISPATCH_PENDING' }]) {
    globalThis.fetch = async () => Response.json({ ...batch, legs: [invalid] });
    await assert.rejects(api.getAdminExchange(id), /invalid exchange details/);
  }
});

test('detail rejects a different exchange and malformed settlement values', async () => {
  const detail = row.replace(/}$/, ',"legs":[]}');
  globalThis.fetch = async () => new Response(detail);
  await assert.rejects(api.getAdminExchange(user), /invalid exchange details/);
  globalThis.fetch = async () => new Response(detail.replace('"remainingAmount":12345678901234.1234', '"remainingAmount":"unknown"'));
  await assert.rejects(api.getAdminExchange(id), /invalid exchange details/);
});

test('direct batches expose only a target request and keep the original status during review and recovery', async () => {
  const amounts = { sourceCurrency: 'NGN', targetCurrency: 'CAD', requestedTargetAmount: '30.0000',
    settledSourceAmount: '10000.0000', settledTargetAmount: '10.0000', remainingTargetAmount: '20.0000' };
  const batch = { ...JSON.parse(row), requestedAmount: '30.0000', allocatedAmount: '10.0000', remainingAmount: '20.0000',
    status: 'REQUIRES_REVIEW', requestCoverage: null, amounts };
  for (const currentOutcome of ['PROCESSING', 'REQUIRES_REVIEW', 'RECOVERY_PENDING']) {
    const open = { ...batch, currentOutcome };
    mockHistory(open);
    assert.deepEqual((await api.searchAdminExchanges()).content, [open]);
    assert.deepEqual(await api.getAdminExchange(id), { ...open, legs: [] });
  }
  const done = { ...batch, currentOutcome: 'PARTIALLY_SETTLED', requestCoverage: 'PARTIALLY_SETTLED' };
  mockHistory(done);
  assert.deepEqual((await api.searchAdminExchanges()).content, [done]);
  assert.deepEqual(await api.getAdminExchange(id), { ...done, legs: [] });
  for (const change of [{ currentOutcome: 'PROCESSING' }, { requestCoverage: 'UNKNOWN' },
    { amounts: { ...amounts, requestedSourceAmount: '100000' } }, { amounts: { ...amounts, settledTargetAmount: '-1' } }]) {
    mockHistory({ ...done, ...change });
    await assert.rejects(api.searchAdminExchanges(), /invalid exchange list/);
    await assert.rejects(api.getAdminExchange(id), /invalid exchange details/);
  }
});

test('a recovered offer displays only consistent per-offer recovery evidence', async () => {
  const leg = { matchId: id, offerId: id, creatorUserId: user, status: 'REQUIRES_REVIEW', resolution: 'NO_FUNDS_RESERVED',
    matchedAmount: '10.0000', counterAmount: '10000.0000', rate: '1000.00', transactionId: null };
  for (const recoveryOutcome of ['NO_FUNDS_RESERVED', 'FUNDS_RETURNED', 'UNKNOWN']) {
    globalThis.fetch = async () => Response.json({ ...JSON.parse(row), legs: [{ ...leg, recoveryOutcome }] });
    if (recoveryOutcome === 'NO_FUNDS_RESERVED') assert.equal((await api.getAdminExchange(id)).legs[0].recoveryOutcome, recoveryOutcome);
    else await assert.rejects(api.getAdminExchange(id), /invalid exchange details/);
  }
});
