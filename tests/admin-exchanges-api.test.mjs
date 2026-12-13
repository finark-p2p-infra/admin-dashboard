import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/features/exchanges/api/adminExchangesApi.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const api = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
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
