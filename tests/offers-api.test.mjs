import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { assertSameCommand } from './load-api.mjs';
import { createServer } from 'vite';

const loader = await createServer({
  configFile: false, server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
});
after(() => loader.close());
const api = await loader.ssrLoadModule('/src/features/offers/api/offersApi.ts');
const { indicativeRate, validateOfferAmounts } = await loader.ssrLoadModule('/src/features/offers/offerAmounts.ts');
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

const offer = '{"offerId":"ae86aa75-1c52-4e1e-a93f-70966bed7714","userId":"00000000-0000-4000-8000-000000000010","fromCurrency":"CAD","toCurrency":"NGN","totalAmount":12345678901234.1234,"filledAmount":0.0001,"remainingAmount":12345678901234.1233,"rate":0.00000001,"minMatchAmount":null,"maxMatchAmount":100.0000,"status":"OPEN","expiresAt":"2035-01-01T12:00:00Z","createdAt":"2026-01-01T12:00:00Z"}';
const units = { CAD: 2, NGN: 2, JPY: 0, KWD: 3 };
const payload = { fromCurrency: 'CAD', toCurrency: 'NGN', amount: '12345678901234.120000', expectedReceiveAmount: '24691357802468.24000',
  minMatchAmount: null, maxMatchAmount: '100.0000', expiresAt: '2035-01-01T12:00:00Z' };

/** Return a V2 receipt with the supplied exact number tokens, including any saved historical terms. */
function offerReceipt(terms) {
  return new Response(`{"offerId":"${matchedOfferId}","userId":"00000000-0000-4000-8000-000000000010",
    "fromCurrency":"${terms.fromCurrency}","toCurrency":"${terms.toCurrency}","totalAmount":${terms.amount},
    "expectedReceiveAmount":${terms.expectedReceiveAmount},"filledAmount":0.0000,"remainingAmount":${terms.amount},
    "rate":2.00000000,"minMatchAmount":${terms.minMatchAmount},"maxMatchAmount":${terms.maxMatchAmount},
    "status":"OPEN","expiresAt":${JSON.stringify(terms.expiresAt ?? null)},"createdAt":"2026-01-01T12:00:00Z"}`, { status: 201 });
}

/** Return the Offer service's flat page metadata and a raw JSON record. */
function pageResponse(content = offer, metadata = '"page":0,"size":20,"totalElements":1') {
  return new Response(`{"content":[${content}],${metadata}}`, { status: 200 });
}

const matchedOfferId = 'ae86aa75-1c52-4e1e-a93f-70966bed7714';
const matchId = '00000000-0000-4000-8000-000000000002';
const matcherUserId = '00000000-0000-4000-8000-000000000012';
const matchedAt = '2026-12-01T14:02:59.123456Z';
const matchRow = `{"matchId":"${matchId}","offerId":"${matchedOfferId}","matcherUserId":"${matcherUserId}","counterAmount":123456789012345.6789,"matchedAmount":0.00010000,"matchedAt":"${matchedAt}"}`;

const partialOffer = { offerId: matchedOfferId, status: 'PARTIALLY_FILLED', fromCurrency: 'CAD',
  filledAmount: '123456789012345.6789', remainingAmount: '0.5000' };
const capacity = `{"offerId":"${matchedOfferId}","currency":"CAD","status":"PARTIALLY_FILLED",
  "claimedAmount":123456789012345.6789,"settledAmount":123456789012345.6788,
  "pendingAmount":0.0001,"remainingAmount":0.5000,"availableAmount":0.5}`;

test('offer capacity uses one read-only aggregate and preserves exact settled, pending and restored amounts', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return new Response(capacity); };
  assert.deepEqual(await api.getOfferCapacity(partialOffer), {
    offerId: matchedOfferId, status: partialOffer.status, currency: 'CAD',
    claimedAmount: '123456789012345.6789', settledAmount: '123456789012345.6788',
    pendingAmount: '0.0001', remainingAmount: '0.5000', availableAmount: '0.5',
  });
  assert.ok(calls[0].init.signal instanceof AbortSignal);
  assert.deepEqual(calls, [{ url: `/internal/admin/exchanges/offers/${matchedOfferId}/capacity`, init: {
    mode: 'same-origin', referrerPolicy: 'no-referrer', signal: calls[0].init.signal,
    method: 'GET', credentials: 'same-origin', redirect: 'error', cache: 'no-store', headers: { Accept: 'application/json', 'X-Correlation-ID': calls[0].init.headers['X-Correlation-ID'] },
  } }]);
});

test('Offer may withhold the remainder for either currency even without an explicit maker minimum', async () => {
  globalThis.fetch = async () => new Response(capacity.replace('"availableAmount":0.5', '"availableAmount":0'));
  for (const terms of [{ minMatchAmount: '1.0000' }, { minMatchAmount: null, rate: '0.01000000' }]) {
    const data = await api.getOfferCapacity({ ...partialOffer, ...terms });
    assert.equal(data.remainingAmount, '0.5000');
    assert.equal(data.availableAmount, '0');
  }
});

test('offer capacity rejects inconsistent, unavailable or unsupported results instead of substituting zeros', async () => {
  for (const body of [capacity.replace(matchedOfferId, matchId), capacity.replace('CAD', 'NGN'),
    capacity.replace('PARTIALLY_FILLED', 'CANCELLED'), capacity.replace('.6789', '.6788'),
    capacity.replace('0.5000', '0.4999'), capacity.replace('"availableAmount":0.5', '"availableAmount":1'),
    capacity.replace('"availableAmount":0.5', '"availableAmount":0.4'),
    capacity.replace('0.0001', '-0.0001'), capacity.replace('0.0001', 'null'), '{}']) {
    globalThis.fetch = async () => new Response(body);
    await assert.rejects(api.getOfferCapacity(partialOffer), /snapshot does not match/);
  }
  for (const status of [202, 403, 404, 409, 503]) {
    globalThis.fetch = async () => new Response('upstream diagnostic', { status });
    await assert.rejects(api.getOfferCapacity(partialOffer), error => {
      assert.equal(error.status, status);
      assert.match(error.message, /Reference [a-f0-9-]{36}$/);
      assert.doesNotMatch(error.message, /upstream diagnostic/);
      return true;
    });
  }
  let called = false;
  globalThis.fetch = async () => { called = true; };
  await assert.rejects(api.getOfferCapacity({ ...partialOffer, offerId: '../invalid' }), /valid offer/);
  assert.equal(called, false);
});

test('inactive offers keep unclaimed amounts separate from availability', async () => {
  for (const status of ['CANCELLED', 'EXPIRED']) {
    const inactive = capacity.replace('PARTIALLY_FILLED', status);
    globalThis.fetch = async () => new Response(inactive);
    await assert.rejects(api.getOfferCapacity({ ...partialOffer, status }), /snapshot does not match/);
    globalThis.fetch = async () => new Response(inactive.replace('"availableAmount":0.5', '"availableAmount":0.0000'));
    const data = await api.getOfferCapacity({ ...partialOffer, status });
    assert.equal(data.remainingAmount, '0.5000');
    assert.equal(data.availableAmount, '0.0000');
  }
});

/** Produce the Match History API page with raw precision-sensitive JSON tokens. */
function matchHistoryResponse(content, metadata) {
  return new Response(`{"content":[${content}],${metadata}}`);
}

test('offer match history requests one page and retains exact decimal tokens and server row order', async () => {
  const olderMatchId = '00000000-0000-4000-8000-000000000000';
  const olderMatchDate = '2026-12-01T13:59:00Z';
  globalThis.fetch = async (url, init) => {
    assert.equal(url, `/internal/admin/exchanges/offers/${matchedOfferId}/matches?page=1&size=20`);
    assert.equal(init.method, 'GET');
    assert.equal(init.cache, 'no-store');
    const older = matchRow.replace(matchId, olderMatchId).replace(matchedAt, olderMatchDate);
    return matchHistoryResponse(`${matchRow},${older}`, '"page":1,"size":20,"totalElements":22,"totalPages":2,"first":false,"last":true');
  };
  const first = { matchId, offerId: matchedOfferId, matcherUserId, counterAmount: '123456789012345.6789', matchedAmount: '0.00010000', matchedAt };
  assert.deepEqual(await api.listOfferMatches(matchedOfferId, 1), {
    content: [first, { ...first, matchId: olderMatchId, matchedAt: olderMatchDate }],
    page: 1, size: 20, totalElements: 22, totalPages: 2, first: false, last: true,
  });
});

test('offer match history distinguishes empty pages from unavailable or invalid data', async () => {
  const empty = '"page":0,"size":20,"totalElements":0,"totalPages":0,"first":true,"last":true';
  globalThis.fetch = async () => matchHistoryResponse('', empty);
  assert.deepEqual(await api.listOfferMatches(matchedOfferId), {
    content: [], page: 0, size: 20, totalElements: 0, totalPages: 0, first: true, last: true,
  });
  const single = '"page":0,"size":20,"totalElements":1,"totalPages":1,"first":true,"last":true';
  for (const invalid of [matchRow.replace(matchedOfferId, matchId), matchRow.replace(matchedAt, 'unknown'),
    matchRow.replace('0.00010000', '-0.00010000')]) {
    globalThis.fetch = async () => matchHistoryResponse(invalid, single);
    await assert.rejects(api.listOfferMatches(matchedOfferId), /invalid offer match/);
  }
  globalThis.fetch = async () => matchHistoryResponse('', empty.replace('"page":0', '"page":1'));
  await assert.rejects(api.listOfferMatches(matchedOfferId), /invalid match history pagination/);
  globalThis.fetch = async () => new Response('upstream diagnostic', { status: 503 });
  await assert.rejects(api.listOfferMatches(matchedOfferId), { message: /^Exchange request failed .*Reference [a-f0-9-]{36}$/, status: 503 });
});

test('offer listing uses admin filters and preserves decimal precision', async () => {
  let url;
  globalThis.fetch = async (input) => { url = input; return pageResponse(); };
  const result = await api.listOffers({ status: 'OPEN', userId: '00000000-0000-4000-8000-000000000010', page: 0, size: 20 });
  assert.match(url, /status=OPEN/);
  assert.match(url, /userId=00000000-0000-4000-8000-000000000010/);
  assert.equal(result.totalPages, 1);
  assert.equal(result.content[0].totalAmount, '12345678901234.1234');
  assert.equal(result.content[0].remainingAmount, '12345678901234.1233');
  assert.equal(result.content[0].rate, '0.00000001');
  assert.equal(result.content[0].expectedReceiveAmount, undefined);
});

test('admin exclusions are independent and preserve server sorting, page counts and contradictory filters', async () => {
  const userId = JSON.parse(offer).userId;
  let query;
  globalThis.fetch = async url => {
    const request = new URL(url, 'http://localhost');
    assert.equal(request.pathname, '/api/v1/admin/offers');
    query = request.searchParams;
    return query.get('status') === 'CANCELLED' ? pageResponse('', '"page":0,"size":20,"totalElements":0')
      : pageResponse(offer.replace('"OPEN"', '"FULLY_FILLED"'), '"page":1,"size":1,"totalElements":3');
  };
  for (const excludeCancelled of [false, true]) {
    for (const excludeExpired of [false, true]) {
      const result = await api.listOffers({ excludeCancelled, excludeExpired, userId, status: 'FULLY_FILLED', page: 1, size: 1 });
      assert.equal(query.get('excludeCancelled'), excludeCancelled ? 'true' : null);
      assert.equal(query.get('excludeExpired'), excludeExpired ? 'true' : null);
      assert.equal(query.get('userId'), userId);
      assert.equal(query.get('status'), 'FULLY_FILLED');
      assert.equal(query.get('page'), '1');
      assert.equal(query.get('size'), '1');
      assert.deepEqual(query.getAll('sort'), ['createdAt,desc', 'id,asc']);
      assert.equal(result.totalPages, 3);
      assert.equal(result.content[0].status, 'FULLY_FILLED');
    }
  }
  const empty = await api.listOffers({ status: 'CANCELLED', excludeCancelled: true });
  assert.equal(query.get('excludeCancelled'), 'true');
  assert.equal(empty.totalElements, 0);
  assert.deepEqual(empty.content, []);
});

test('malformed metadata and unsupported statuses do not appear to be complete offer pages', async () => {
  globalThis.fetch = async () => pageResponse(offer, '"page":0,"size":0,"totalElements":1');
  await assert.rejects(api.listOffers(), /invalid pagination/);
  globalThis.fetch = async () => pageResponse(offer.replace('"OPEN"', '"FUTURE_STATUS"'));
  await assert.rejects(api.listOffers(), /invalid offer/);
});

test('new offers enforce the gross floor and derive the same eight-place HALF_UP rate as Offer', () => {
  const terms = { fromCurrency: 'NGN', toCurrency: 'CAD', amount: '0.0100', receiveAmount: '0.0100', minimum: '', maximum: '' };
  assert.deepEqual(validateOfferAmounts(terms, units), {});
  for (const field of ['amount', 'receiveAmount', 'minimum', 'maximum']) {
    assert.match(validateOfferAmounts({ ...terms, [field]: '0.0099' }, units)[field], /at least 0\.01/);
  }
  assert.match(validateOfferAmounts({ ...terms, amount: '0.005', receiveAmount: '5' }, units).amount, /at least 0\.01/);
  assert.equal(indicativeRate({ ...terms, amount: '512', receiveAmount: '1' }, units), '0.00195313');
  assert.equal(indicativeRate({ ...terms, amount: '512000.01', receiveAmount: '1000' }, units), '0.00195312');
  assert.equal(indicativeRate({ ...terms, amount: '1.001' }, units), '—');
  assert.equal(indicativeRate({ ...terms, amount: '990000' }, units), '0.00000001');
  assert.deepEqual(validateOfferAmounts({ ...terms, amount: '990000' }, units), {});
  assert.equal(indicativeRate({ ...terms, amount: '2000000' }, units), '0.00000001');
  assert.match(validateOfferAmounts({ ...terms, amount: '3000000' }, units).receiveAmount, /outside the supported range/);
  assert.match(validateOfferAmounts({ ...terms, receiveAmount: '1000000000' }, units).receiveAmount, /outside the supported range/);
  const overflow = { ...terms, amount: '333333333333333.34', receiveAmount: '999999999999999.99' };
  assert.match(validateOfferAmounts(overflow, units).receiveAmount, /exceeds the receiving amount limit/);
  assert.deepEqual(validateOfferAmounts({ ...overflow, maximum: '1' }, units), {});
});

test('price only the largest permitted leg HALF_UP at the receiving scale before checking the floor', () => {
  const terms = { fromCurrency: 'NGN', toCurrency: 'CAD', amount: '1', receiveAmount: '0.49', minimum: '0.0100', maximum: '0.0100' };
  assert.match(validateOfferAmounts(terms, units).maximum, /Increase the maximum/);
  assert.deepEqual(validateOfferAmounts({ ...terms, receiveAmount: '0.50' }, units), {});
  assert.match(validateOfferAmounts({ ...terms, minimum: '0.0200' }, units).maximum, /minimum match/);
  assert.match(validateOfferAmounts({ ...terms, maximum: '1.01' }, units).maximum, /Cannot exceed/);
  const whole = { ...terms, toCurrency: 'JPY', amount: '2', receiveAmount: '1.00000', maximum: '1' };
  assert.deepEqual(validateOfferAmounts(whole, units), {});
  assert.match(validateOfferAmounts({ ...whole, maximum: '0.99' }, units).maximum, /Increase the maximum/);
  const thousandths = { ...terms, toCurrency: 'KWD', receiveAmount: '0.950' };
  assert.deepEqual(validateOfferAmounts(thousandths, units), {});
  assert.match(validateOfferAmounts({ ...thousandths, receiveAmount: '0.949' }, units).maximum, /Increase the maximum/);
});

test('a saved offer below the new minimum can still replay its exact original request', async () => {
  const saved = { ...payload, amount: '0.0050', expectedReceiveAmount: '0.0100', maxMatchAmount: null };
  let sent;
  globalThis.fetch = async (_, init) => {
    sent = init;
    return offerReceipt(saved);
  };
  await api.submitSavedOffer('00000000-0000-4000-8000-000000000010', 'saved-key', saved);
  assert.equal(sent.headers['Idempotency-Key'], 'saved-key');
  assert.deepEqual(JSON.parse(sent.body), saved);
});

test('offer creation carries the selected user, same key, and exact decimal request body', async () => {
  const requests = [];
  globalThis.fetch = async (url, init) => { requests.push({ url, init }); return offerReceipt({ ...payload, expectedReceiveAmount: '24691357802468.2400' }); };
  const result = await api.createOffer('00000000-0000-4000-8000-000000000010', 'original-key', payload, units);
  await api.submitSavedOffer('00000000-0000-4000-8000-000000000010', 'original-key', payload);
  assertSameCommand(requests[0], requests[1]);
  assert.equal(requests[0].url, '/api/v2/offers');
  assert.equal(requests[0].init.headers['X-User-ID'], '00000000-0000-4000-8000-000000000010');
  assert.equal(requests[0].init.headers['Idempotency-Key'], 'original-key');
  assert.deepEqual(JSON.parse(requests[0].init.body), payload);
  assert.equal(result.expectedReceiveAmount, '24691357802468.2400');
});

test('new offers validate both totals and sending-currency limits without creating or rounding an order', async () => {
  const user = '00000000-0000-4000-8000-000000000010';
  const requests = [];
  const terms = { ...payload, fromCurrency: 'KWD', toCurrency: 'JPY', amount: '1.50000',
    expectedReceiveAmount: '3.00000', minMatchAmount: '0.0110', maxMatchAmount: '1.499000' };
  globalThis.fetch = async (_, init) => { requests.push(JSON.parse(init.body)); return offerReceipt(terms); };
  for (const invalid of [{ amount: '1.5001' }, { expectedReceiveAmount: '3.1' }, { minMatchAmount: '0.0111' },
    { maxMatchAmount: '1.4991' }, { amount: '1000000000000000' }, { amount: 1 }, { fromCurrency: 'ZZZ' }, { toCurrency: 'ZZZ' }]) {
    await assert.rejects(api.createOffer(user, 'key', { ...terms, ...invalid }, units), (error) => error.status === 400 && !api.uncertainOutcome(error));
  }
  await assert.rejects(api.createOffer(user, 'key', payload), { code: 'INVALID_OFFER_AMOUNT' });
  await assert.rejects(api.createOffer(user, 'key', { ...payload, amount: '12345678901234.1234' }, units), /2 decimal places/);
  await assert.rejects(api.submitSavedOffer(user, 'key', { ...payload, amount: '1.00001' }), { code: 'INVALID_OFFER_AMOUNT' });
  assert.deepEqual(requests, []);
  await api.createOffer(user, 'key', terms, units);
  assert.deepEqual(requests, [terms]);
});

test('an uncertain historical offer retains its key and all four-place terms until a matching receipt arrives', async () => {
  const user = '00000000-0000-4000-8000-000000000010';
  const saved = { ...payload, amount: '12.3456', expectedReceiveAmount: '24.6912', minMatchAmount: '0.0255', maxMatchAmount: '1.2345' };
  const attempts = [];
  for (const changed of [{ amount: '12.35' }, { expectedReceiveAmount: '24.69' }, { minMatchAmount: '0.03' }, { maxMatchAmount: '1.23' }]) {
    globalThis.fetch = async (url, init) => { attempts.push({ url, init }); return offerReceipt({ ...saved, ...changed }); };
    await assert.rejects(api.submitSavedOffer(user, 'saved-key', saved), (error) => error.ambiguous && api.uncertainOutcome(error));
  }
  globalThis.fetch = async (url, init) => { attempts.push({ url, init }); return offerReceipt(saved); };
  assert.equal((await api.submitSavedOffer(user, 'saved-key', saved)).totalAmount, '12.3456');
  for (const prior of attempts.slice(0, -1)) assertSameCommand(prior, attempts.at(-1));
  assert.deepEqual(JSON.parse(attempts[0].init.body), saved);
});

test('cancellation keeps the supplied key and reason and leaves release to separate recovery', async () => {
  let request;
  const receipt = '{"offerId":"ae86aa75-1c52-4e1e-a93f-70966bed7714","adminId":"00000000-0000-4000-8000-000000000001","status":"CANCELLED","releasedAmount":0.0000,"reason":"Operator request","cancelledAt":"2030-01-01T00:00:00Z"}';
  globalThis.fetch = async (url, init) => { request = { url, init }; return new Response(receipt); };
  const result = await api.cancelOffer('ae86aa75-1c52-4e1e-a93f-70966bed7714', 'cancel-key', 'Operator request');
  assert.equal(request.url, '/api/v1/admin/offers/ae86aa75-1c52-4e1e-a93f-70966bed7714/cancel');
  assert.equal(request.init.headers['Idempotency-Key'], 'cancel-key');
  assert.deepEqual(JSON.parse(request.init.body), { reason: 'Operator request' });
  assert.equal(result.releasedAmount, '0.0000');
  for (const invalid of [receipt.replace('0.0000', '0.0001'), receipt.replace('Operator request', 'Other reason')]) {
    globalThis.fetch = async () => new Response(invalid);
    await assert.rejects(api.cancelOffer(matchedOfferId, 'cancel-key', 'Operator request'), api.uncertainOutcome);
  }
});

test('cancel responses for another offer are treated as unknown results', async () => {
  globalThis.fetch = async () => new Response('{"offerId":"other","adminId":"admin","status":"CANCELLED","releasedAmount":1,"reason":"test","cancelledAt":"2030-01-01T00:00:00Z"}');
  await assert.rejects(api.cancelOffer('expected', 'key', 'test'), (error) => api.uncertainOutcome(error));
});

test('errors retain backend details and ambiguous response statuses require reconciliation', async () => {
  globalThis.fetch = async () => new Response('{"message":"Request validation failed","validationErrors":{"amount":"invalid"}}', { status: 400 });
  await assert.rejects(api.createOffer('user', 'key', payload, units), (error) => error.status === 400 && error.validationErrors.amount === 'invalid');
  for (const status of [undefined, 408, 409, 429, 500, 503]) assert.equal(api.uncertainOutcome(new api.OfferApiError('uncertain', status)), true);
  assert.equal(api.uncertainOutcome(new api.OfferApiError('no bridge identity', 503, 'ADMIN_IDENTITY_NOT_CONFIGURED')), false);
  assert.equal(api.uncertainOutcome(new api.OfferApiError('no selected user', 400, 'USER_IDENTITY_NOT_CONFIGURED')), false);
});

test('marketplace discovery uses the customer identity and maker currency direction without rounding cursor amounts', async () => {
  const captured = [];
  const row = '{"offerId":"ae86aa75-1c52-4e1e-a93f-70966bed7714","fromCurrency":"CAD","toCurrency":"NGN","remainingAmount":12345678901234.1234,"rate":0.00000001,"status":"PARTIALLY_FILLED","expiresAt":"2035-01-01T12:00:00Z"}';
  globalThis.fetch = async (url, init) => {
    captured.push({ url, init });
    return new Response(`{"content":[${row}],"nextCursor":{"rate":0.00000001,"createdAt":"2026-01-01T12:00:00+01:00","offerId":"ae86aa75-1c52-4e1e-a93f-70966bed7714"}}`);
  };
  const search = { userId: '00000000-0000-4000-8000-000000000010', sourceCurrency: 'NGN', targetCurrency: 'CAD', sendAmount: '12345678901234.120000', size: 20 };
  const first = await api.searchMarketplaceOffers(search, units);
  const url = new URL(captured[0].url, 'http://localhost');
  assert.equal(url.pathname, '/api/v1/offers/marketplace/cursor');
  assert.equal(url.searchParams.get('fromCurrency'), 'CAD');
  assert.equal(url.searchParams.get('toCurrency'), 'NGN');
  assert.equal(url.searchParams.get('sendAmount'), '12345678901234.120000');
  assert.equal(url.searchParams.get('allowPartial'), 'true');
  assert.equal(captured[0].init.headers['X-User-ID'], search.userId);
  assert.equal(first.content[0].remainingAmount, '12345678901234.1234');
  assert.equal(first.content[0].rate, '0.00000001');
  assert.deepEqual(first.nextCursor, { rate: '0.00000001', createdAt: '2026-01-01T12:00:00+01:00', offerId: 'ae86aa75-1c52-4e1e-a93f-70966bed7714' });
  await api.searchMarketplaceOffers({ ...search, cursor: first.nextCursor }, units);
  const next = new URL(captured[1].url, 'http://localhost').searchParams;
  assert.equal(next.get('afterRate'), '0.00000001');
  assert.equal(next.get('afterCreatedAt'), '2026-01-01T12:00:00+01:00');
  assert.equal(next.get('afterId'), first.nextCursor.offerId);
});

test('marketplace discovery rejects incomplete or invalid input without a request', async () => {
  globalThis.fetch = async () => { throw new Error('must not send'); };
  const valid = { userId: '00000000-0000-4000-8000-000000000010', sourceCurrency: 'NGN', targetCurrency: 'CAD', sendAmount: '1' };
  for (const fields of [{ userId: '' }, { targetCurrency: 'NGN' }, { sendAmount: '0' }, { sendAmount: '0.0099' }, { sendAmount: '1.00001' }, { size: 101 },
    { cursor: { rate: '1', createdAt: '2026-01-01T12:00:00Z' } }]) {
    await assert.rejects(api.searchMarketplaceOffers({ ...valid, ...fields }, units), (error) => error.status === 400);
  }
  await assert.rejects(api.searchMarketplaceOffers(valid), { code: 'INVALID_MARKETPLACE_SEARCH' });
});

test('marketplace discovery validates the active customer budget independently of the offered currency', async () => {
  const sent = [];
  globalThis.fetch = async url => { sent.push(new URL(url, 'http://localhost').searchParams.get('sendAmount')); return Response.json({ content: [], nextCursor: null }); };
  for (const [sourceCurrency, sendAmount, excess] of [['JPY', '1.00000', '1.1'], ['NGN', '1.12000', '1.121'], ['KWD', '1.12300', '1.1231']]) {
    const query = { userId: matcherUserId, sourceCurrency, targetCurrency: 'CAD', sendAmount };
    await assert.rejects(api.searchMarketplaceOffers({ ...query, sendAmount: excess }, units), { code: 'INVALID_MARKETPLACE_SEARCH' });
    await api.searchMarketplaceOffers(query, units);
  }
  assert.deepEqual(sent, ['1.00000', '1.12000', '1.12300']);
});

test('marketplace discovery rejects malformed or mismatched pages rather than hiding errors', async () => {
  const valid = { userId: '00000000-0000-4000-8000-000000000010', sourceCurrency: 'NGN', targetCurrency: 'CAD', sendAmount: '1' };
  for (const body of ['{"content":[]}', '{"content":[],"nextCursor":{}}',
    '{"content":[{"offerId":"ae86aa75-1c52-4e1e-a93f-70966bed7714","fromCurrency":"NGN","toCurrency":"CAD","remainingAmount":1,"rate":1,"status":"OPEN","expiresAt":"2035-01-01T12:00:00Z"}],"nextCursor":null}']) {
    globalThis.fetch = async () => new Response(body);
    await assert.rejects(api.searchMarketplaceOffers(valid, units), /invalid marketplace/);
  }
  globalThis.fetch = async () => new Response('{"content":[],"nextCursor":null}');
  assert.deepEqual(await api.searchMarketplaceOffers(valid, units), { content: [], nextCursor: null });
});

test('admin and marketplace reads accept explicit no-expiry and reject a malformed timestamp', async () => {
  const openEnded = offer.replace('"expiresAt":"2035-01-01T12:00:00Z"', '"expiresAt":null');
  globalThis.fetch = async () => pageResponse(openEnded);
  assert.equal((await api.listOffers()).content[0].expiresAt, null);

  const search = { userId: '00000000-0000-4000-8000-000000000010', sourceCurrency: 'NGN', targetCurrency: 'CAD', sendAmount: '40' };
  const row = '{"offerId":"ae86aa75-1c52-4e1e-a93f-70966bed7714","fromCurrency":"CAD","toCurrency":"NGN","remainingAmount":12.3456,"rate":1000,"status":"OPEN","expiresAt":null}';
  globalThis.fetch = async () => new Response(`{"content":[${row}],"nextCursor":null}`);
  const page = await api.searchMarketplaceOffers(search, units);
  assert.equal(page.content[0].expiresAt, null);
  assert.equal(page.content[0].remainingAmount, '12.3456');
  globalThis.fetch = async () => pageResponse(openEnded.replace('"expiresAt":null', '"expiresAt":"unknown"'));
  await assert.rejects(api.listOffers(), /invalid offer/);
});

test('expired terms are refused before a new request but an interrupted creation replays exactly', async () => {
  const expired = { ...payload, autoExpire: true, expiresAt: '2020-01-01T00:00:00Z' };
  const userId = JSON.parse(offer).userId;
  let sent;
  globalThis.fetch = async (url, init) => { sent = init; return offerReceipt(expired); };
  await assert.rejects(api.createOffer(userId, 'new', expired, units), { code: 'INVALID_OFFER_EXPIRY' });
  assert.equal(sent, undefined);
  await api.submitSavedOffer(userId, 'original', expired);
  assert.equal(sent.headers['Idempotency-Key'], 'original');
  assert.deepEqual(JSON.parse(sent.body), expired);
});

test('open-ended creation sends the original key without a timestamp', async () => {
  const requests = [];
  const { expiresAt, ...terms } = payload;
  const original = { ...terms, autoExpire: false };
  globalThis.fetch = async (url, init) => { requests.push({ url, init }); return offerReceipt(original); };
  const userId = '00000000-0000-4000-8000-000000000010';
  assert.equal((await api.createOffer(userId, 'open-ended-key', original, units)).expiresAt, null);
  await api.submitSavedOffer(userId, 'open-ended-key', original);
  assertSameCommand(requests[0], requests[1]);
  assert.deepEqual(JSON.parse(requests[0].init.body), original);

  for (const invalid of [{ ...original, expiresAt }, { ...terms, autoExpire: true }, { ...payload, expiresAt: 'invalid' }]) {
    await assert.rejects(api.createOffer(userId, 'key', invalid, units), (error) => error.code === 'INVALID_OFFER_EXPIRY');
  }
  assert.equal(requests.length, 2);
});

const recoveryOffer = {
  offerId: 'ae86aa75-1c52-4e1e-a93f-70966bed7714',
  userId: '00000000-0000-4000-8000-000000000010',
  fromCurrency: 'CAD',
};
const recoveryId = '086dd07c-39e1-4378-bd4d-8e33e93121cb';
const recoveryKey = 'b8305a38-3721-4299-b758-ee0ef2731747';
const reference = 'offer-recovery-test-reference';
const recoveryPath = `/api/v1/offers/${recoveryOffer.offerId}/recoveries`;

/** Create a service-shaped recovery result with exact number tokens. */
function recoveryResponse(status, amount, timestamp = null, httpStatus = 200, failureReference = null) {
  return new Response(`{"offerId":"${recoveryOffer.offerId}","recoveryId":"${recoveryId}","currency":"CAD",
    "status":"${status}","amount":${amount},"createdAt":"2026-12-10T15:00:00Z","confirmedAt":${JSON.stringify(timestamp)},
    "failureReference":${JSON.stringify(failureReference)}}`, { status: httpStatus, headers: { 'X-Correlation-Id': reference } });
}

test('inactive recovery data preserves exact accounting and checks ownership and currency', async () => {
  const contents = `{"offerId":"${recoveryOffer.offerId}","userId":"${recoveryOffer.userId}","currency":"CAD",
    "offerStatus":"EXPIRED","remainingUnmatchedAmount":12345678901234.1234,"recoverableAmount":12345678901234.1233,
    "confirmedRecoveredAmount":0.0000,"unavailableClaimedAmount":40.0000,"pendingRecoveryId":"${recoveryId}","requiresReview":false}`;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, `/api/v1/offers/${recoveryOffer.offerId}/inactive-funds`);
    assert.equal(init.credentials, 'same-origin');
    assert.match(init.headers.get('X-Correlation-Id'), /^[\da-f-]{36}$/i);
    return new Response(contents);
  };
  const result = await api.getInactiveOfferFunds(recoveryOffer);
  assert.equal(result.recoverableAmount, '12345678901234.1233');
  assert.equal(result.confirmedRecoveredAmount, '0.0000');
  assert.equal(result.unavailableClaimedAmount, '40.0000');
  assert.equal(result.pendingRecoveryId, recoveryId);
  assert.equal(result.canAttemptRecovery, false);

  // Older reservations are authorized for a live eligibility check, even when no amount is known yet.
  const provisional = contents.replace('"EXPIRED"', '"CANCELLED"').replace('12345678901234.1233', '0.0000')
    .replace(`"${recoveryId}","requiresReview":false`, 'null,"requiresReview":true,"canAttemptRecovery":true');
  globalThis.fetch = async () => new Response(provisional);
  const provisionalFunds = await api.getInactiveOfferFunds(recoveryOffer);
  assert.equal(provisionalFunds.canAttemptRecovery, true);
  assert.equal(provisionalFunds.recoverableAmount, '0.0000');
  assert.equal(provisionalFunds.requiresReview, true);

  for (const body of [contents.replace('"CAD"', '"NGN"'), contents.replace(recoveryOffer.userId, recoveryId),
    contents.replace('"EXPIRED"', '"OPEN"'), contents.replace('12345678901234.1233', '-1'),
    provisional.replace('"canAttemptRecovery":true', '"canAttemptRecovery":"true"')]) {
    globalThis.fetch = async () => new Response(body);
    await assert.rejects(api.getInactiveOfferFunds(recoveryOffer), /invalid recovery details/);
  }
});

test('recovery replays the same key, checks status via GET, and resumes the exact operation', async () => {
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url, init });
    return url.endsWith('/resume')
      ? recoveryResponse('CONFIRMED', '12345678901234.1234', '2026-12-10T15:00:02Z')
      : recoveryResponse('PENDING', '12345678901234.1234', null, url === recoveryPath ? 202 : 200);
  };
  const pending = await api.startOfferRecovery(recoveryOffer, recoveryKey);
  await api.startOfferRecovery(recoveryOffer, recoveryKey);
  const read = await api.getOfferRecovery(recoveryOffer, pending.recoveryId);
  const confirmed = await api.resumeOfferRecovery(recoveryOffer, pending.recoveryId);
  assert.equal(pending.status, 'PENDING');
  assert.equal(pending.confirmedAt, null);
  assert.equal(pending.correlationId, reference);
  assert.equal(read.amount, '12345678901234.1234');
  assert.equal(confirmed.status, 'CONFIRMED');
  assert.equal(confirmed.amount, pending.amount);
  const traces = requests.map(({ init }) => init.headers.get('X-Correlation-Id'));
  assert.equal(new Set(traces).size, requests.length);
  for (const trace of traces) assert.match(trace, /^[\da-f-]{36}$/i);
  assert.deepEqual(requests.map(({ url, init }) => [url, init.method, init.credentials, init.headers.get('Idempotency-Key')]), [
    [recoveryPath, 'POST', 'same-origin', recoveryKey],
    [recoveryPath, 'POST', 'same-origin', recoveryKey],
    [`${recoveryPath}/${recoveryId}`, undefined, 'same-origin', null],
    [`${recoveryPath}/${recoveryId}/resume`, 'POST', 'same-origin', null],
  ]);
});

test('absent or contradictory recovery receipts cannot mark a payment as confirmed', async () => {
  const malformed = [
    new Response('{}', { status: 202 }),
    recoveryResponse('CONFIRMED', '80', null),
    recoveryResponse('CONFIRMED', '80', '2026-12-10T15:00:02Z', 202),
    recoveryResponse('PENDING', '80', '2026-12-10T15:00:02Z', 202),
    recoveryResponse('PENDING', '80', null, 200),
    recoveryResponse('NO_FUNDS', '80'),
  ];
  for (const result of malformed) {
    globalThis.fetch = async () => result;
    await assert.rejects(api.startOfferRecovery(recoveryOffer, recoveryKey), (error) => api.uncertainOutcome(error));
  }
  globalThis.fetch = async () => recoveryResponse('CONFIRMED', '80', '2026-12-10T15:00:02Z');
  await assert.rejects(api.getOfferRecovery(recoveryOffer, recoveryKey), /invalid recovery result/);
  globalThis.fetch = async () => recoveryResponse('NO_FUNDS', '0.0000');
  assert.equal((await api.startOfferRecovery(recoveryOffer, recoveryKey)).status, 'NO_FUNDS');
});

test('a definitive failed recovery retains the persisted reference and never reports a release', async () => {
  const failureReference = 'original-failed-wallet-attempt';
  globalThis.fetch = async () => recoveryResponse('FAILED', '34.0000', null, 200, failureReference);
  for (const result of [await api.startOfferRecovery(recoveryOffer, recoveryKey), await api.getOfferRecovery(recoveryOffer, recoveryId)]) {
    assert.equal(result.status, 'FAILED');
    assert.equal(result.failureReference, failureReference);
    assert.equal(result.correlationId, reference);
    assert.equal(result.confirmedAt, null);
  }
  for (const result of [recoveryResponse('FAILED', '0', null, 200, failureReference), recoveryResponse('FAILED', '34'),
    recoveryResponse('FAILED', '34', '2026-12-10T15:00:02Z', 200, failureReference),
    recoveryResponse('FAILED', '34', null, 200, 'invalid,reference')]) {
    globalThis.fetch = async () => result;
    await assert.rejects(api.resumeOfferRecovery(recoveryOffer, recoveryId), (error) =>
      api.uncertainOutcome(error) && error.correlationId === reference);
  }
});

test('recovery failures report the accepted reference or the original reference if the proxy supplied no valid one', async () => {
  for (const [status, errorCode] of [[409, 'OFFER_RECOVERY_REVIEW_REQUIRED'], [503, 'OFFER_RECOVERY_CHECK_UNAVAILABLE']]) {
    globalThis.fetch = async () => new Response(JSON.stringify({ errorCode }), { status, headers: { 'X-Correlation-Id': reference } });
    await assert.rejects(api.startOfferRecovery(recoveryOffer, recoveryKey), (error) =>
      api.recoveryStartRejected(error) && error.correlationId === reference);
  }

  let sentReference;
  globalThis.fetch = async (url, init) => {
    sentReference = init.headers.get('X-Correlation-Id');
    return new Response('Gateway unavailable', { status: 503, headers: { 'X-Correlation-Id': 'invalid,reference' } });
  };
  await assert.rejects(api.getOfferRecovery(recoveryOffer, recoveryId), (error) =>
    !api.recoveryStartRejected(error) && api.uncertainOutcome(error) && error.correlationId === sentReference);
});

test('an echoed private key is never a recovery failure reference', async () => {
  globalThis.fetch = async () => recoveryResponse('FAILED', '34', null, 200, recoveryKey);
  await assert.rejects(api.startOfferRecovery(recoveryOffer, recoveryKey), error => {
    assert.ok(api.uncertainOutcome(error));
    assert.ok(!error.message.includes(recoveryKey));
    assert.equal(error.correlationId, reference);
    return true;
  });
});

test('routing and server failures cannot impersonate a local identity refusal', async () => {
  for (const status of [404, 500]) {
    globalThis.fetch = async () => Response.json({ code: 'ADMIN_IDENTITY_NOT_CONFIGURED' }, { status });
    await assert.rejects(api.cancelOffer(matchedOfferId, 'key', 'reviewed'), api.uncertainOutcome);
  }
});

test('review the largest permitted match for the creator and preserve the approved rule on replay', async () => {
  const owner = JSON.parse(offer).userId;
  const terms = { amount: '100', receiveAmount: '100000', minimum: '', maximum: '50', fromCurrency: 'CAD', toCurrency: 'NGN' };
  const preview = { feeConfigId: matchedOfferId, feeConfigVersion: 4, feeCurrency: 'NGN', deductionSource: 'RECEIVE',
    totalSendDebitAmount: 50, feeAmount: 500, netReceiveAmount: 49500 };
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (url === '/api/v1/fees/settlements/participant-preview') return Response.json(preview);
    if (calls.length === 2) throw Error('lost');
    return offerReceipt(JSON.parse(init.body));
  };
  const price = await api.previewCreatorFee(owner, terms, units);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers['X-User-Id'], owner);
  assert.deepEqual(JSON.parse(calls[0].init.body), { role: 'CREATOR', sendCurrency: 'CAD', receiveCurrency: 'NGN',
    sendAmount: '50', receiveAmount: '50000.0000' });
  assert.equal(price.netReceiveAmount, '49500');
  const reviewed = { ...payload, amount: '100', expectedReceiveAmount: '100000', maxMatchAmount: '50',
    creatorFeeConfigId: price.feeConfigId };
  await assert.rejects(api.createOffer(owner, 'approved-key', reviewed, units));
  await api.submitSavedOffer(owner, 'approved-key', reviewed);
  assertSameCommand(calls[1], calls[2]);
  assert.equal(JSON.parse(calls[1].init.body).creatorFeeConfigId, matchedOfferId);
  for (const change of [{ feeConfigId: null }, { feeAmount: 501 }, { totalSendDebitAmount: 51 },
    { feeCurrency: 'CAD' }, { deductionSource: 'SEND' }, { netReceiveAmount: 0 }]) {
    globalThis.fetch = async () => Response.json({ ...preview, ...change });
    await assert.rejects(api.previewCreatorFee(owner, terms, units), /verified/);
  }
  globalThis.fetch = async () => Response.json({ ...preview, feeAmount: 0, netReceiveAmount: 50000 });
  assert.equal((await api.previewCreatorFee(owner, terms, units)).feeAmount, '0');
  const stale = { errorCode: 'CREATOR_PRICE_CHANGED', message: 'The creator fee changed. Review the new price before creating an offer.' };
  globalThis.fetch = async () => Response.json(stale, { status: 409 });
  await assert.rejects(api.createOffer(owner, 'fresh-key', reviewed, units), { confirmedRefusal: true });
  stale.errorCode = 'IDEMPOTENCY_CONFLICT';
  await assert.rejects(api.createOffer(owner, 'fresh-key', reviewed, units), { confirmedRefusal: false });
});
