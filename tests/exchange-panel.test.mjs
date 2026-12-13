import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { createServer } from 'vite';

const customer = '00000000-0000-4000-8000-000000000001';
const otherCustomer = '00000000-0000-4000-8000-000000000002';
const offer = '00000000-0000-4000-8000-000000000003';
const firstQuote = '00000000-0000-4000-8000-000000000004';
const batchId = '00000000-0000-4000-8000-000000000005';
const secondQuote = '00000000-0000-4000-8000-000000000006';
const legacyKey = 'p2p-exchange-confirmation-v1';
let loader;
let ExchangePanel;
let NeedsReviewPage;
let confirmations;
let exchangeSubmissionNotice;

before(async () => {
  loader = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    configFile: false,
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true },
  });
  ({ default: ExchangePanel } = await loader.ssrLoadModule('/src/features/exchanges/components/ExchangePanel.tsx'));
  ({ default: NeedsReviewPage } = await loader.ssrLoadModule('/src/features/exchanges/pages/NeedsReviewPage.tsx'));
  confirmations = await loader.ssrLoadModule('/src/features/exchanges/api/exchangeConfirmations.ts');
  ({ exchangeSubmissionNotice } = await loader.ssrLoadModule('/src/features/exchanges/casePresentation.ts'));
});

after(async () => { await loader?.close(); });

/** Isolate the test's local storage and restore the global after each test. */
function browserStorage(t) {
  const entries = new Map();
  const storage = {
    get length() { return entries.size; },
    key: (index) => [...entries.keys()][index] ?? null,
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: (key) => entries.delete(key),
  };
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  t.after(() => {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else delete globalThis.localStorage;
  });
  return storage;
}

/** Build the original confirmation response shape for the selected settlement status. */
function result(status) {
  return {
    batchId, status, sourceCurrency: 'CAD', targetCurrency: 'NGN', requestedAmount: '100',
    allocatedAmount: status === 'SETTLED' ? '100' : '0', remainingAmount: status === 'SETTLED' ? '0' : '100', legs: [],
  };
}

/** Render the actual quote control, checking that exchange status and retry stayed off the form. */
function reviewQuoteIsDisabled(userId = customer, offerIds = [offer]) {
  const html = renderToStaticMarkup(createElement(ExchangePanel, {
    search: userId && { userId, sourceCurrency: 'CAD', targetCurrency: 'NGN', sendAmount: '5' },
    offerIds,
    onLockChange: () => {},
  }));
  assert.doesNotMatch(html, /Exchange status|Resume settlement|Retry confirmation/);
  const button = html.match(/<button\b[^>]*>Review quote<\/button>/)?.[0];
  assert.ok(button, 'Review quote should be present');
  return /\sdisabled(?:\s|=|>)/.test(button);
}

/** Render Needs Review with optional preloaded detail and unfiltered history rows. */
function renderReview(path, exchange, rows) {
  const client = new QueryClient();
  if (exchange) client.setQueryData(['admin-exchange', exchange.batchId], exchange);
  if (rows) client.setQueryData(['admin-exchanges', { page: 0, size: 20 }], {
    content: rows, page: 0, size: 20, totalElements: rows.length, totalPages: 1,
  });
  return renderToStaticMarkup(createElement(QueryClientProvider, { client },
    createElement(MemoryRouter, { initialEntries: [path] }, createElement(NeedsReviewPage))));
}

test('saved outcomes never disable quoting for a valid selection, including the same customer', (t) => {
  const storage = browserStorage(t);
  for (const status of [undefined, 'PENDING', 'REQUIRES_REVIEW', 'PARTIALLY_SETTLED', 'UNMATCHED', 'SETTLED']) {
    storage.setItem(legacyKey, JSON.stringify({ userId: customer, quoteId: firstQuote, key: 'original-confirmation',
      result: status === undefined ? undefined : result(status) }));
    assert.equal(reviewQuoteIsDisabled(), false, status);
    assert.equal(reviewQuoteIsDisabled(otherCustomer), false, status);
  }
  assert.equal(reviewQuoteIsDisabled(customer, []), true);
  assert.equal(reviewQuoteIsDisabled(null), true);
});

test('an unknown and a pending confirmation for the same customer retain independent replay identities', async (t) => {
  browserStorage(t);
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    const quoteId = JSON.parse(init.body).quoteId;
    requests.push({ path, quoteId, key: init.headers['Idempotency-Key'], userId: init.headers['X-User-ID'],
      persistedKey: confirmations.savedExchangeConfirmations().find(item => item.quoteId === quoteId)?.key });
    if (requests.length === 1) throw new TypeError('Connection lost');
    if (requests.length === 2) return Response.json(result('PENDING'), { status: 202 });
    return Response.json(result('SETTLED'), { status: 201 });
  });

  assert.equal((await confirmations.submitExchangeConfirmation(customer, firstQuote)).kind, 'uncertain');
  assert.equal((await confirmations.submitExchangeConfirmation(customer, secondQuote)).result.status, 'PENDING');
  const saved = confirmations.savedExchangeConfirmations();
  assert.deepEqual(saved.map(item => [item.quoteId, item.batchId]), [[firstQuote, undefined], [secondQuote, batchId]]);
  assert.notEqual(saved[0].key, saved[1].key);
  assert.equal((await confirmations.resumeExchangeConfirmation(saved[0])).result.status, 'SETTLED');
  assert.deepEqual(confirmations.savedExchangeConfirmations(), [saved[1]]);
  assert.deepEqual(requests.map(request => request.key), [saved[0].key, saved[1].key, saved[0].key]);
  assert.ok(requests.every(request => request.path === '/api/v1/exchanges' && request.userId === customer && request.key === request.persistedKey));
});

test('exchange history opens the saved pending exchange and replays its original confirmation', async (t) => {
  const storage = browserStorage(t);
  storage.setItem(legacyKey, JSON.stringify({ userId: customer, quoteId: firstQuote, key: 'original-confirmation', result: result('PENDING') }));
  const path = `/transactions/review?view=history&batchId=${batchId}`;
  const exchange = { ...result('PENDING'), userId: customer, quoteId: firstQuote };
  const history = renderReview(path, exchange);
  assert.match(history, /Find exchanges/);
  assert.match(history, /Exchange details/);
  assert.match(history, /Resume settlement/);
  assert.doesNotMatch(renderReview(path, { ...exchange, status: 'REQUIRES_REVIEW' }), /Resume settlement/);
  assert.doesNotMatch(renderReview(path, { ...exchange, userId: otherCustomer }), /Resume settlement/);
  assert.doesNotMatch(renderReview(path, { ...exchange, settlementStatus: 'PENDING' }), /Resume settlement/);

  const [saved] = confirmations.savedExchangeConfirmations();
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json(result('SETTLED'), { status: 201 }));

  assert.equal(saved.batchId, batchId);
  assert.equal((await confirmations.resumeExchangeConfirmation(saved)).result.status, 'SETTLED');
  assert.equal(send.mock.calls[0].arguments[1].headers['Idempotency-Key'], 'original-confirmation');
  assert.deepEqual(confirmations.savedExchangeConfirmations(), []);
});

test('history distinguishes outcomes and opens only outstanding cases in a mixed batch', (t) => {
  browserStorage(t);
  const path = `/transactions/review?view=history&batchId=${batchId}`;
  const leg = { offerId: offer, status: 'REQUIRES_REVIEW', counterAmount: '1', matchedAmount: '1000', rate: '1000' };
  const history = renderReview(path, { ...result('REQUIRES_REVIEW'), resolution: 'REQUIRES_REVIEW', legs: [
    { ...leg, matchId: firstQuote, resolution: 'FUNDS_RETURNED' },
    { ...leg, matchId: secondQuote, resolution: 'NO_FUNDS_RESERVED' },
    { ...leg, matchId: customer, resolution: 'RECOVERY_PENDING' },
    { ...leg, matchId: otherCustomer, resolution: null },
  ] });
  assert.match(history, /Recorded execution · Requires review/);
  assert.match(history, /Leg 1 · Funds returned/);
  assert.match(history, /Leg 2 · No funds reserved/);
  assert.match(history, /Leg 3 · Recovery pending/);
  assert.match(history, /Leg 4 · Requires review/);
  assert.deepEqual([...history.matchAll(/aria-label="Open case for match ([^"]+)"/g)].map(match => match[1]), [customer, otherCustomer]);
});

test('verified settlement with queued legs never offers the saved confirmation for replay', (t) => {
  const storage = browserStorage(t);
  storage.setItem(legacyKey, JSON.stringify({ userId: customer, quoteId: firstQuote, key: 'original-confirmation', result: result('PENDING') }));
  const history = renderReview(`/transactions/review?view=history&batchId=${batchId}`, {
    ...result('PENDING'), userId: customer, quoteId: firstQuote, resolution: 'PARTIALLY_SETTLED',
    legs: [{ matchId: firstQuote, status: 'SETTLED', resolution: 'SETTLEMENT_VERIFIED', beforeReconciliation: 'REQUIRES_REVIEW' },
      { matchId: secondQuote, status: 'QUEUED', resolution: null }],
  });
  assert.match(history, /Recorded execution · Pending/);
  assert.match(history, /Partially settled/);
  assert.match(history, /Leg 1 · Settlement verified/);
  assert.match(history, /Before verification · Requires review/);
  assert.doesNotMatch(history, /Resume settlement|Retry confirmation|Open case for match/);
});

test('history shows closed-queue settlement alongside recovery without presenting skipped amounts as transfers', (t) => {
  browserStorage(t);
  const path = `/transactions/review?view=history&batchId=${batchId}`;
  const summary = { ...result('PENDING'), userId: customer, createdAt: '2026-12-01T00:00:00Z',
    resolution: 'FUNDS_RETURNED', settlementStatus: 'UNMATCHED' };
  const leg = { offerId: offer, counterAmount: '1.00', matchedAmount: '50.00', rate: '50', transactionId: null };
  const history = renderReview(path, { ...summary, legs: [
    { ...leg, matchId: firstQuote, status: 'DISPATCH_PENDING', resolution: 'FUNDS_RETURNED' },
    { ...leg, matchId: secondQuote, status: 'SKIPPED' },
  ] }, [summary]);
  assert.match(history, /Funds returned.*Settlement · Unmatched.*Pending.*<\/table>/s);
  assert.match(history, /Current outcome · <strong>Funds returned<\/strong>.*Settlement · Unmatched.*Recorded execution · Pending/s);
  assert.match(history, /Leg 2 · Skipped.*No funds moved\./s);
  assert.doesNotMatch(history.split('Leg 2 · Skipped')[1], /1\.00 CAD|50\.00 NGN|Send:|Receive:|Open case for match|Participant fees/);
});

test('identical settlement and resolution appear once per history view with separate source shortfall', (t) => {
  browserStorage(t);
  const exchange = { ...result('REQUIRES_REVIEW'), userId: customer, createdAt: '2026-12-01T00:00:00Z',
    resolution: 'PARTIALLY_SETTLED', settlementStatus: 'PARTIALLY_SETTLED', allocatedAmount: '50', remainingAmount: '50',
    requestedSourceAmount: '3.0000', quotedSourceAmount: '2.0000', unallocatedSourceAmount: '1.0000' };
  const history = renderReview(`/transactions/review?view=history&batchId=${batchId}`, exchange, [exchange]);
  assert.equal(history.match(/Partially settled/g)?.length, 2);
  assert.match(history, /Unmatched: 1\.0000 CAD/);
  assert.match(history, /Settled: 50 NGN · Remaining: 50 NGN/);
});

test('unresolved cases omits the saved confirmations panel and history can open an unknown quote', (t) => {
  const storage = browserStorage(t);
  storage.setItem(legacyKey, JSON.stringify({ userId: customer, quoteId: firstQuote, key: 'original-confirmation' }));
  const cases = renderReview('/transactions/review');
  assert.match(cases, /Case queue/);
  assert.doesNotMatch(cases, /Saved confirmations|Retry confirmation|Resume settlement/);

  const history = renderReview(`/transactions/review?view=history&quoteId=${firstQuote}`);
  assert.match(history, /Exchange ID or saved quote ID/);
  assert.match(history, /Retry confirmation/);
  assert.match(history, new RegExp(`Quote ${firstQuote} · Outcome unknown`));
  assert.doesNotMatch(history, /Saved confirmations/);
});

test('submission notifications distinguish full settlement from partial, pending, unknown, and rejected outcomes', () => {
  const settled = exchangeSubmissionNotice({ kind: 'reported', result: result('SETTLED') }, '0.0000');
  assert.equal(settled.severity, 'success');
  assert.equal(settled.path, `/transactions/review?view=history&batchId=${batchId}`);
  assert.equal(exchangeSubmissionNotice({ kind: 'reported', result: result('SETTLED') }, '0.0001').message, 'Exchange partially settled.');
  for (const status of ['PENDING', 'REQUIRES_REVIEW', 'PARTIALLY_SETTLED', 'UNMATCHED']) {
    assert.equal(exchangeSubmissionNotice({ kind: 'reported', result: result(status) }, '0').severity, 'warning', status);
  }
  const unknown = exchangeSubmissionNotice({ kind: 'uncertain', message: 'Connection lost.', quoteId: firstQuote }, '0');
  assert.equal(unknown.severity, 'warning');
  assert.equal(unknown.path, `/transactions/review?view=history&quoteId=${firstQuote}`);
  const rejected = exchangeSubmissionNotice({ kind: 'rejected', message: 'The quote expired.' }, '0');
  assert.equal(rejected.severity, 'warning');
  assert.equal(rejected.message, 'The quote expired.');
});
