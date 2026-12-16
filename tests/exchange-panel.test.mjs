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
const quoteKey = 'p2p-exchange-confirmation-v2:' + firstQuote;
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

/** Render the quote control with Wallet metadata, keeping status and retry actions off the form. */
function reviewQuoteIsDisabled(userId = customer, offerIds = [offer], minorUnits = { CAD: 2, NGN: 2 }, sendAmount = '5') {
  const html = renderToStaticMarkup(createElement(ExchangePanel, {
    search: userId && { userId, sourceCurrency: 'CAD', targetCurrency: 'NGN', sendAmount },
    offerIds, minorUnits,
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

test('new quotes require both active currencies and an exact sending budget', () => {
  assert.equal(reviewQuoteIsDisabled(customer, [offer], {}), true);
  assert.equal(reviewQuoteIsDisabled(customer, [offer], { CAD: 2 }), true);
  assert.equal(reviewQuoteIsDisabled(customer, [offer], { NGN: 2 }), true);
  assert.equal(reviewQuoteIsDisabled(customer, [offer], { CAD: 2, NGN: 2 }, '1.011'), true);
  assert.equal(reviewQuoteIsDisabled(customer, [offer], { CAD: 2, NGN: 2 }, '1.01000'), false);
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

/** Matching confirmed this quote expired before any exchange was accepted. */
function unusedExpiry() {
  return Response.json({ status: 409, error: 'Conflict', errorCode: 'QUOTE_EXPIRED_UNUSED', quoteId: firstQuote,
    message: 'Quote has expired; request a new quote', timestamp: '2030-01-01T00:00:00Z' },
  { status: 409, headers: { 'X-Correlation-ID': batchId } });
}

test('a fresh unused expiry warns once without a retry action and preserves unrelated confirmations', async (t) => {
  const storage = browserStorage(t);
  const unrelated = JSON.stringify({ userId: customer, quoteId: secondQuote, key: 'second' });
  storage.setItem(legacyKey, unrelated);
  const send = t.mock.method(globalThis, 'fetch', async () => unusedExpiry());
  const outcome = await confirmations.submitExchangeConfirmation(customer, firstQuote);
  assert.equal(outcome.kind, 'rejected');
  assert.equal(outcome.retryKey, undefined);
  const notice = exchangeSubmissionNotice(outcome, '0');
  assert.equal(notice.severity, 'warning');
  assert.match(notice.message, new RegExp(`expired.*Request a new quote.*Reference ${batchId}`));
  assert.equal(notice.path, undefined);
  assert.equal(send.mock.callCount(), 1);
  assert.equal(storage.getItem(quoteKey), null);
  assert.equal(storage.getItem(legacyKey), unrelated);
});

test('a confirmed unused expiry retires matching saved requests and leaves no batch lookup on reload', async (t) => {
  const storage = browserStorage(t);
  const saved = { userId: customer, quoteId: firstQuote, key: 'original' };
  const path = `/transactions/review?view=history&quoteId=${firstQuote}`;
  const send = t.mock.method(globalThis, 'fetch', async (_path, init) => {
    assert.equal(init.headers['Idempotency-Key'], saved.key);
    return unusedExpiry();
  });
  for (const slots of [[legacyKey], [quoteKey], [legacyKey, quoteKey]]) {
    for (const slot of slots) storage.setItem(slot, JSON.stringify(saved));
    assert.match(renderReview(path), /Retry confirmation/);
    const outcome = await confirmations.resumeExchangeConfirmation(confirmations.savedExchangeConfirmations()[0]);
    assert.equal(outcome.kind, 'rejected');
    assert.match(outcome.message, /Request a new quote/);
    assert.equal(storage.length, 0);
    const history = renderReview(path);
    assert.match(history, /No saved confirmation for this quote/);
    assert.doesNotMatch(history, /Retry confirmation|Refresh status|Resume settlement/);
  }
  assert.equal(send.mock.callCount(), 3);
});

test('expiry cannot discard accepted, changed or damaged confirmations during a replay', async (t) => {
  const storage = browserStorage(t);
  const saved = { userId: customer, quoteId: firstQuote, key: 'original' };
  let replacement;
  t.mock.method(globalThis, 'fetch', async () => {
    if (replacement) storage.setItem(...replacement);
    return unusedExpiry();
  });
  for (const change of [
    [quoteKey, JSON.stringify({ ...saved, batchId })], [quoteKey, JSON.stringify({ ...saved, userId: otherCustomer })],
    [quoteKey, JSON.stringify({ ...saved, key: 'another' })], [quoteKey, JSON.stringify({ ...saved, quoteId: secondQuote })],
    [quoteKey, '{'], [quoteKey, JSON.stringify({ ...saved, batchId: null })],
    [legacyKey, JSON.stringify({ ...saved, result: result('PENDING') })],
    [legacyKey, JSON.stringify({ ...saved, result: result('SETTLED') })],
  ]) {
    storage.setItem(quoteKey, JSON.stringify(saved));
    storage.setItem(legacyKey, JSON.stringify(saved));
    replacement = change;
    const outcome = await confirmations.resumeExchangeConfirmation(saved);
    assert.equal(outcome.kind, 'uncertain');
    assert.doesNotMatch(outcome.message, /Request a new quote/);
    assert.equal(storage.getItem(change[0]), change[1]);
    assert.equal(storage.length, 2);
  }
  storage.removeItem(legacyKey);
  replacement = undefined;
  assert.equal((await confirmations.resumeExchangeConfirmation({ ...saved, batchId })).kind, 'uncertain');
  assert.equal(storage.getItem(quoteKey), JSON.stringify(saved));
});

test('a failed expiry cleanup leaves the original request and a traceable warning', async (t) => {
  const storage = browserStorage(t);
  t.mock.method(storage, 'removeItem', () => { throw Error('Storage unavailable'); });
  t.mock.method(globalThis, 'fetch', async () => unusedExpiry());
  const outcome = await confirmations.submitExchangeConfirmation(customer, firstQuote);
  assert.equal(outcome.kind, 'uncertain');
  assert.match(outcome.message, new RegExp(`Reference ${batchId}`));
  assert.doesNotMatch(outcome.message, /Request a new quote/);
  assert.equal(confirmations.savedExchangeConfirmations()[0].quoteId, firstQuote);
});

test('a generic expiry conflict and unreadable reply retain the key until Matching returns the original batch', async (t) => {
  const storage = browserStorage(t);
  const attempts = [];
  t.mock.method(globalThis, 'fetch', async (_path, init) => {
    attempts.push(init.headers['Idempotency-Key']);
    if (attempts.length === 1) return Response.json({ message: 'Quote has expired' }, { status: 409 });
    if (attempts.length === 2) return new Response('{', { status: 409 });
    return Response.json(result('SETTLED'), { status: 201 });
  });
  assert.equal((await confirmations.submitExchangeConfirmation(customer, firstQuote)).kind, 'uncertain');
  const [saved] = confirmations.savedExchangeConfirmations();
  assert.equal((await confirmations.resumeExchangeConfirmation(saved)).kind, 'uncertain');
  assert.deepEqual(confirmations.savedExchangeConfirmations(), [saved]);
  assert.equal((await confirmations.resumeExchangeConfirmation(saved)).result.batchId, batchId);
  assert.deepEqual(attempts, [saved.key, saved.key, saved.key]);
  assert.equal(storage.length, 0);
});

test('an unreadable legacy record does not prevent a wallet refusal or completion from clearing a new request', async (t) => {
  const storage = browserStorage(t);
  storage.setItem(legacyKey, '{');
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json(result('SETTLED'), { status: 201 }));
  send.mock.mockImplementationOnce(async () => Response.json({
    status: 422, errorCode: 'RECEIVING_WALLET_INELIGIBLE', currency: 'NGN',
  }, { status: 422 }));
  const refusal = await confirmations.submitExchangeConfirmation(customer, firstQuote);
  assert.equal(refusal.kind, 'rejected');
  assert.ok(refusal.retryKey);
  assert.equal(storage.getItem(quoteKey), null);
  const completion = await confirmations.submitExchangeConfirmation(customer, firstQuote, refusal.retryKey);
  assert.equal(completion.result.status, 'SETTLED');
  assert.equal(storage.getItem(quoteKey), null);
  assert.equal(storage.getItem(legacyKey), '{');
});

test('wallet refusals preserve the active quote and key for explicit retry without an unknown history record', async (t) => {
  browserStorage(t);
  const attempts = [];
  t.mock.method(globalThis, 'fetch', async (path, init) => {
    attempts.push([path, init.headers['X-User-ID'], init.headers['Idempotency-Key'], init.body]);
    if (attempts.length === 3) return Response.json(result('SETTLED'), { status: 201 });
    const status = attempts.length === 1 ? 422 : 503;
    const errorCode = status === 422 ? 'RECEIVING_WALLET_INELIGIBLE' : 'RECEIVING_WALLET_UNVERIFIED';
    return Response.json({ status, errorCode, currency: 'NGN' }, { status, headers: { 'X-Correlation-ID': batchId } });
  });
  let retryKey;
  for (let attempt = 1; attempt <= 2; attempt++) {
    const outcome = await confirmations.submitExchangeConfirmation(customer, firstQuote, retryKey);
    assert.equal(attempts.length, attempt);
    assert.equal(outcome.kind, 'rejected');
    retryKey = outcome.retryKey;
    assert.ok(retryKey);
    assert.equal(retryKey, attempts[0][2]);
    const notice = exchangeSubmissionNotice(outcome, '0');
    assert.equal(notice.severity, 'warning');
    assert.match(notice.message, new RegExp(`NGN receiving wallet.*Reference ${batchId}`));
    assert.equal(notice.path, undefined);
    assert.ok(!notice.message.includes(retryKey));
    assert.deepEqual(confirmations.savedExchangeConfirmations(), []);
  }
  const accepted = await confirmations.submitExchangeConfirmation(customer, firstQuote, retryKey);
  assert.equal(accepted.result.status, 'SETTLED');
  assert.deepEqual(attempts, [attempts[0], attempts[0], attempts[0]]);
});

test('a delayed wallet refusal preserves an accepted replay and its resume action in another tab', async (t) => {
  browserStorage(t);
  let reply;
  const delayed = new Promise(resolve => { reply = resolve; });
  const send = t.mock.method(globalThis, 'fetch', async () => Response.json(result('PENDING'), { status: 202 }));
  send.mock.mockImplementationOnce(() => delayed);
  const original = confirmations.submitExchangeConfirmation(customer, firstQuote);
  const [saved] = confirmations.savedExchangeConfirmations();
  assert.equal((await confirmations.resumeExchangeConfirmation(saved)).result.status, 'PENDING');
  reply(Response.json({ status: 422, errorCode: 'RECEIVING_WALLET_INELIGIBLE', currency: 'NGN' }, { status: 422 }));
  const outcome = await original;
  assert.equal(outcome.kind, 'uncertain');
  assert.doesNotMatch(outcome.message, /declined|needs an active/);
  assert.deepEqual(confirmations.savedExchangeConfirmations(), [{ ...saved, batchId }]);
  const path = exchangeSubmissionNotice(outcome, '0').path;
  assert.match(renderReview(path, { ...result('PENDING'), userId: customer, quoteId: firstQuote }), /Resume settlement/);
  assert.equal(send.mock.callCount(), 2);
});

test('a delayed wallet refusal cannot delete another confirmation key for the same quote', async (t) => {
  const storage = browserStorage(t);
  let reply;
  t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { reply = resolve; }));
  const original = confirmations.submitExchangeConfirmation(customer, firstQuote);
  const [saved] = confirmations.savedExchangeConfirmations();
  const newer = { ...saved, key: 'newer-identity' };
  storage.setItem(storage.key(0), JSON.stringify(newer));
  reply(Response.json({ status: 503, errorCode: 'RECEIVING_WALLET_UNVERIFIED', currency: 'NGN' }, { status: 503 }));
  assert.equal((await original).kind, 'uncertain');
  assert.deepEqual(confirmations.savedExchangeConfirmations(), [newer]);
});

test('an inconclusive submission and a refused replay retain the original identity for history', async (t) => {
  browserStorage(t);
  const attempts = [];
  t.mock.method(globalThis, 'fetch', async (_path, init) => {
    attempts.push(init.headers['Idempotency-Key']);
    if (attempts.length === 1) return Response.json({}, { status: 503 });
    return Response.json({ status: 503, errorCode: 'RECEIVING_WALLET_UNVERIFIED', currency: 'NGN' }, { status: 503 });
  });
  const original = await confirmations.submitExchangeConfirmation(customer, firstQuote);
  assert.equal(original.kind, 'uncertain');
  assert.match(original.message, /outcome unknown.*Reference/);
  assert.equal(attempts.length, 1);
  const [saved] = confirmations.savedExchangeConfirmations();
  const retry = await confirmations.resumeExchangeConfirmation(saved);
  assert.equal(retry.kind, 'uncertain');
  assert.deepEqual(attempts, [saved.key, saved.key]);
  assert.deepEqual(confirmations.savedExchangeConfirmations(), [saved]);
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

const partiallyCovered = {
  ...result('SETTLED'), userId: customer, quoteId: firstQuote, createdAt: '2026-12-01T00:00:00Z',
  sourceCurrency: 'NGN', targetCurrency: 'CAD', requestedAmount: '50', allocatedAmount: '50',
  currentOutcome: 'SETTLED', requestCoverage: 'PARTIALLY_SETTLED',
  amounts: { sourceCurrency: 'NGN', targetCurrency: 'CAD', requestedSourceAmount: '100000.0000', quotedSourceAmount: '50000.0000',
    quotedTargetAmount: '50.0000', settledSourceAmount: '50000.0000', settledTargetAmount: '50.0000',
    unquotedSourceAmount: '50000.0000', unsettledSourceAmount: '0.0000', unfulfilledSourceAmount: '50000.0000',
    remainingTargetAmount: '0.0000' },
};

test('a fully settled quote and partial request are labelled separately in history and the notice', (t) => {
  browserStorage(t);
  const row = { ...partiallyCovered, status: 'PARTIALLY_SETTLED', resolution: 'PARTIALLY_SETTLED' };
  const history = renderReview(`/transactions/review?view=history&batchId=${batchId}`, row, [row]);
  assert.equal(history.match(/Target · Settled/g)?.length, 2);
  assert.equal(history.match(/Original request · Partially settled/g)?.length, 2);
  assert.match(history, /Outside the quote.*50000\.0000 NGN.*Quoted but unsettled.*0\.0000 NGN/s);
  assert.match(history, /Gross settled.*50000\.0000 NGN → 50\.0000 CAD/s);
  const notice = exchangeSubmissionNotice({ kind: 'reported', result: partiallyCovered }, '0');
  assert.equal(notice.severity, 'warning');
  assert.match(notice.message, /Quote settled\. 50000\.0000 NGN was outside the quote/);
});

test('history separates quoted but unsettled principal from source never quoted and from confirmed releases', (t) => {
  browserStorage(t);
  const amounts = { ...partiallyCovered.amounts, settledSourceAmount: '30000.0000', settledTargetAmount: '30.0000',
    unsettledSourceAmount: '20000.0000', unfulfilledSourceAmount: '70000.0000', remainingTargetAmount: '20.0000' };
  const row = { ...partiallyCovered, status: 'PARTIALLY_SETTLED', currentOutcome: 'PARTIALLY_SETTLED', amounts,
    allocatedAmount: '30.0000', remainingAmount: '20.0000' };
  const history = renderReview(`/transactions/review?view=history&batchId=${batchId}`, row);
  assert.match(history, /Quoted but unsettled.*20000\.0000 NGN.*Total unfulfilled.*70000\.0000 NGN/s);
  assert.match(history, /Target outstanding.*20\.0000 CAD/s);
  assert.doesNotMatch(history, /Returned to available balance|provisional/);
});

test('a four-place residual from historical liquidity remains visible in history and the confirmation notice', (t) => {
  browserStorage(t);
  const amounts = { ...partiallyCovered.amounts, requestedSourceAmount: '100000.0000',
    quotedSourceAmount: '99999.9999', settledSourceAmount: '99999.9999', unquotedSourceAmount: '0.0001',
    unfulfilledSourceAmount: '0.0001' };
  const row = { ...partiallyCovered, amounts };
  const history = renderReview(`/transactions/review?view=history&batchId=${batchId}`, row);
  assert.match(history, /Outside the quote.*0\.0001 NGN/s);
  const notice = exchangeSubmissionNotice({ kind: 'reported', result: row }, '0');
  assert.equal(notice.severity, 'warning');
  assert.match(notice.message, /0\.0001 NGN was outside the quote/);
});

test('unconfirmed dispatch, open review and recovery are provisional until Matching records a definitive decision', (t) => {
  browserStorage(t);
  const path = `/transactions/review?view=history&batchId=${batchId}`;
  const leg = { offerId: offer, matchId: firstQuote, counterAmount: '10000.0000', matchedAmount: '10.0000', rate: '1000' };
  for (const [currentOutcome, recoveryOutcome, label] of [
    ['PROCESSING', null, 'Dispatch pending'], ['REQUIRES_REVIEW', null, 'Requires review'],
    ['RECOVERY_PENDING', 'RECOVERY_PENDING', 'Recovery pending'],
    ['UNMATCHED', 'FUNDS_RETURNED', 'Funds returned'], ['UNMATCHED', 'NO_FUNDS_RESERVED', 'No funds reserved'],
  ]) {
    const open = currentOutcome !== 'UNMATCHED';
    const row = { ...result('PENDING'), sourceCurrency: 'NGN', targetCurrency: 'CAD', userId: customer, quoteId: null,
      currentOutcome, requestCoverage: open ? null : 'UNMATCHED', resolution: recoveryOutcome,
      amounts: { requestedTargetAmount: '10.0000', settledSourceAmount: '0', settledTargetAmount: '0', remainingTargetAmount: '10.0000' },
      legs: [{ ...leg, status: currentOutcome === 'PROCESSING' ? 'DISPATCH_PENDING' : 'REQUIRES_REVIEW', recoveryOutcome }] };
    const history = renderReview(path, row);
    assert.ok(history.includes('Leg 1 · ' + label));
    assert.equal(history.includes('Amounts are provisional'), open);
    assert.equal(history.includes('Open case for match'), open);
    assert.equal(history.includes('Returned to available balance · 10000.0000 NGN'), recoveryOutcome === 'FUNDS_RETURNED');
    assert.doesNotMatch(history, /Outside the quote|Total unfulfilled|Quoted exchange/);
    const notice = exchangeSubmissionNotice({ kind: 'reported', result: { ...row, amounts: { ...row.amounts, sourceCurrency: 'NGN' } } }, '0');
    assert.equal(notice.message.includes('was returned'), recoveryOutcome === 'FUNDS_RETURNED');
    assert.equal(notice.message.includes('No funds were reserved'), recoveryOutcome === 'NO_FUNDS_RESERVED');
  }
});

test('a confirmed customer recovery prevents a pending record from offering resume', (t) => {
  const storage = browserStorage(t);
  storage.setItem(legacyKey, JSON.stringify({ userId: customer, quoteId: firstQuote, key: 'original-confirmation', result: result('PENDING') }));
  const row = { ...partiallyCovered, status: 'PENDING', currentOutcome: 'UNMATCHED', requestCoverage: 'UNMATCHED',
    amounts: { ...partiallyCovered.amounts, settledTargetAmount: '0', settledSourceAmount: '0',
      unfulfilledSourceAmount: '100000', unsettledSourceAmount: '50000', remainingTargetAmount: '50' },
    legs: [{ offerId: offer, matchId: firstQuote, counterAmount: '50000', matchedAmount: '50',
      status: 'REQUIRES_REVIEW', recoveryOutcome: 'FUNDS_RETURNED' }] };
  const history = renderReview(`/transactions/review?view=history&batchId=${batchId}`, row);
  assert.match(history, /Target · Unmatched/);
  assert.match(history, /Recorded execution · Pending/);
  assert.match(history, /Returned to available balance · 50000 NGN/);
  assert.doesNotMatch(history, /Resume settlement|Retry confirmation|Open case for match/);
});

test('a returned reservation on a rejected offer preserves explicit resume for the remaining processing work', (t) => {
  const storage = browserStorage(t);
  storage.setItem(legacyKey, JSON.stringify({ userId: customer, quoteId: firstQuote, key: 'original-confirmation', result: result('PENDING') }));
  const processing = { ...partiallyCovered, status: 'PENDING', currentOutcome: 'PROCESSING', requestCoverage: null,
    resolution: 'PENDING', amounts: { ...partiallyCovered.amounts, settledTargetAmount: '0', settledSourceAmount: '0',
      unfulfilledSourceAmount: '100000', unsettledSourceAmount: '50000', remainingTargetAmount: '50' },
    legs: [{ offerId: offer, matchId: firstQuote, counterAmount: '20000', matchedAmount: '20',
      status: 'REJECTED', resolution: null, recoveryOutcome: 'FUNDS_RETURNED' },
    { offerId: otherCustomer, matchId: secondQuote, counterAmount: '30000', matchedAmount: '30', status: 'QUEUED' }] };
  const history = renderReview(`/transactions/review?view=history&batchId=${batchId}`, processing);
  assert.match(history, /Resume settlement/);
  assert.match(history, /Returned to available balance · 20000 NGN/);
  assert.match(history, /Amounts are provisional/);
  assert.doesNotMatch(history, /Open case for match/);
});
