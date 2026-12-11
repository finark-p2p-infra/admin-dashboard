import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

/** Load the real case API and the shared lossless parser without changing bundler configuration. */
function moduleUrl(source) {
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext } }).outputText;
  return `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`;
}

const fees = await readFile(new URL('../src/features/fees/api/feesApi.ts', import.meta.url), 'utf8');
const source = await readFile(new URL('../src/features/exchanges/api/operationsCasesApi.ts', import.meta.url), 'utf8');
const api = await import(moduleUrl(source.replace('../../fees/api/feesApi', moduleUrl(fees))));
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

const id = 'a0000000-0000-4000-8000-000000000001';
const batchId = 'a0000000-0000-4000-8000-000000000002';
const transactionId = 'a0000000-0000-4000-8000-000000000003';
const timestamp = '2026-12-10T10:01:02-05:00';
const exact = '12345678901234.1234';
const summary = {
  matchId: id, batchId, path: 'MANUAL_BATCH', customerId: id, offerId: id, transactionId,
  matchingStatus: 'REQUIRES_REVIEW', operationPhase: 'TRANSACTION_REQUESTED', holdReason: 'DOWNSTREAM_OUTCOME_UNKNOWN',
  sourceCurrency: 'NGN', sourceAmount: exact, targetCurrency: 'CAD', targetAmount: '12345.6789',
  openedAt: timestamp, ageSeconds: 20, heldAt: timestamp, dispatchStartedAt: null, recoveryId: null,
  recoveryStatus: null, recoveryUpdatedAt: null, lastRecordedEvidence: { outcome: 'UNKNOWN', recordedAt: timestamp },
};
const event = {
  id, matchId: id, transactionId, recoveryId: null, actorId: id, actorRole: 'INVESTIGATOR',
  action: 'INVESTIGATE', decision: 'OBSERVED', evidenceOutcome: 'UNKNOWN', evidenceAt: timestamp,
  beforeState: 'REQUIRES_REVIEW', afterState: 'REQUIRES_REVIEW', reason: null, startedAt: timestamp, finishedAt: timestamp,
};
const evidence = {
  matchId: id, offerId: id, transactionId, matchingStatus: 'REQUIRES_REVIEW', operationPhase: 'TRANSACTION_REQUESTED',
  sourceAmount: exact, targetAmount: '12345.6789', settlementOutcome: 'FENCED', eligibleForRecovery: true,
  fees: [
    { userId: id, feeCalculationId: id, currency: 'NGN', deductionSource: 'SEND',
      lockedAmount: exact, chargedAmount: '0.0000', debitLedgerEntryId: null, revenueEntryId: null },
  ],
  recovery: null,
};

/** Convert selected monetary fixture values to raw JSON numbers, as Matching does for BigDecimal. */
function json(value) {
  return new Response(JSON.stringify(value).replaceAll(`"${exact}"`, exact));
}

test('queue reads the exact filters and keeps decimal tokens and historical evidence', async () => {
  let request;
  const controller = new AbortController();
  globalThis.fetch = async (url, init) => {
    request = { url, init };
    return json({ items: [summary], page: 2, size: 10, hasNext: true });
  };
  const page = await api.searchOperationsExchangeCases({ batchId, transactionId, page: 2, size: 10 }, controller.signal);
  assert.deepEqual(page, { items: [summary], page: 2, size: 10, hasNext: true });
  const url = new URL(request.url, 'http://localhost');
  assert.equal(url.pathname, '/internal/matching/operations/exchange-cases');
  assert.deepEqual(Object.fromEntries(url.searchParams), { page: '2', size: '10', batchId, transactionId });
  assert.equal(request.init.method, 'GET');
  assert.equal(request.init.signal, controller.signal);
  assert.equal(new Headers(request.init.headers).has('authorization'), false);
});

test('detail reads audit pagination and separates fresh eligibility, permission and charges', async () => {
  globalThis.fetch = async (url, init) => {
    assert.equal(url, `/internal/matching/operations/exchange-cases/${id}?auditPage=1&auditSize=5`);
    assert.equal(init.method, 'GET');
    assert.equal(init.cache, 'no-store');
    return json({ summary, evidence, actions: { canInvestigate: false, canRecover: false },
      audit: { items: [event], page: 1, size: 5, hasNext: true } });
  };
  const result = await api.getOperationsExchangeCase(id.toUpperCase(), { auditPage: 1, auditSize: 5 });
  assert.equal(result.summary.lastRecordedEvidence.outcome, 'UNKNOWN');
  assert.equal(result.evidence.settlementOutcome, 'FENCED');
  assert.equal(result.evidence.eligibleForRecovery, true);
  assert.equal(result.actions.canRecover, false);
  assert.equal(result.evidence.fees[0].lockedAmount, exact);
  assert.equal(result.evidence.fees[0].chargedAmount, '0.0000');
  assert.deepEqual(result.audit.items, [event]);
  assert.equal(result.audit.hasNext, true);
});

test('invalid references or pages are rejected before a request', async () => {
  globalThis.fetch = () => assert.fail('The case client must validate inputs before fetching.');
  await assert.rejects(api.getOperationsExchangeCase('../investigations'), /valid match ID/);
  await assert.rejects(api.searchOperationsExchangeCases({ transactionId: 'unrelated' }), /valid Settlement transaction ID/);
  await assert.rejects(api.searchOperationsExchangeCases({ size: 101 }), /valid operations case page/);
  await assert.rejects(api.getOperationsExchangeCase(id, { auditPage: 100_000_000, auditSize: 100 }), /valid operations case page/);
});

test('inconsistent eligibility, history, and pending release amounts fail closed', async () => {
  const base = {
    summary, evidence, actions: { canInvestigate: true, canRecover: true },
    audit: { items: [event], page: 0, size: 25, hasNext: false },
  };
  globalThis.fetch = async () => json(base);
  assert.equal((await api.getOperationsExchangeCase(id)).actions.canRecover, true);
  globalThis.fetch = async () => json({ ...base, summary: { ...summary, transactionId: null } });
  assert.equal((await api.getOperationsExchangeCase(id)).evidence.transactionId, transactionId);
  for (const malformed of [
    { ...base, evidence: { ...evidence, eligibleForRecovery: false } },
    { ...base, evidence: { ...evidence, settlementOutcome: 'UNKNOWN' } },
    { ...base, evidence: { ...evidence, transactionId: batchId } },
    { ...base, audit: { ...base.audit, items: [{ ...event, matchId: batchId }] } },
    { ...base, evidence: { ...evidence, recovery: {
      recoveryId: id, batchId, matchId: id, transactionId, status: 'WALLET_PENDING',
      offerOutcome: 'CAPACITY_RESTORED', reason: 'WALLET_RELEASE_UNCONFIRMED', releasedAmount: '1.00', currency: 'NGN',
      initiatedBy: id, initiatedRole: 'CUSTOMER', createdAt: timestamp, updatedAt: timestamp,
    } } },
  ]) {
    globalThis.fetch = async () => json(malformed);
    await assert.rejects(api.getOperationsExchangeCase(id), /invalid exchange case data/);
  }
});

test('read errors are actionable and omit the raw upstream response', async () => {
  for (const [status, expected] of [[403, /access .* denied/i], [404, /no exchange case/i], [503, /case reader configuration/i]]) {
    globalThis.fetch = async () => new Response('private upstream details', { status });
    await assert.rejects(api.getOperationsExchangeCase(id), error => {
      assert.doesNotMatch(error.message, /private upstream details/);
      assert.match(error.message, expected);
      return true;
    });
  }
});
