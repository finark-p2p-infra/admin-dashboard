import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

// Exercise the production adapter with service-shaped JSON and exact decimal tokens.
const source = await readFile(new URL('../src/features/offers/api/offersApi.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const api = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

const offer = '{"offerId":"ae86aa75-1c52-4e1e-a93f-70966bed7714","userId":"00000000-0000-4000-8000-000000000010","fromCurrency":"CAD","toCurrency":"NGN","totalAmount":12345678901234.1234,"filledAmount":0.0001,"remainingAmount":12345678901234.1233,"rate":0.00000001,"minMatchAmount":null,"maxMatchAmount":100.0000,"status":"OPEN","expiresAt":"2035-01-01T12:00:00Z","createdAt":"2026-01-01T12:00:00Z"}';
const payload = { fromCurrency: 'CAD', toCurrency: 'NGN', amount: '12345678901234.1234', expectedReceiveAmount: '500.0001',
  minMatchAmount: null, maxMatchAmount: '100.0000', expiresAt: '2035-01-01T12:00:00Z' };

/** Return the Offer service's flat page metadata and a raw JSON record. */
function pageResponse(content = offer, metadata = '"page":0,"size":20,"totalElements":1') {
  return new Response(`{"content":[${content}],${metadata}}`, { status: 200 });
}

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

test('malformed metadata and unsupported statuses do not appear to be complete offer pages', async () => {
  globalThis.fetch = async () => pageResponse(offer, '"page":0,"size":0,"totalElements":1');
  await assert.rejects(api.listOffers(), /invalid pagination/);
  globalThis.fetch = async () => pageResponse(offer.replace('"OPEN"', '"FUTURE_STATUS"'));
  await assert.rejects(api.listOffers(), /invalid offer/);
});

test('offer creation carries the selected user, same key, and exact decimal request body', async () => {
  const requests = [];
  globalThis.fetch = async (url, init) => { requests.push({ url, init }); return new Response(offer.replace('"status"', '"expectedReceiveAmount":500.0001,"status"'), { status: 201 }); };
  const result = await api.createOffer('00000000-0000-4000-8000-000000000010', 'original-key', payload);
  await api.createOffer('00000000-0000-4000-8000-000000000010', 'original-key', payload);
  assert.deepEqual(requests[0], requests[1]);
  assert.equal(requests[0].url, '/api/v2/offers');
  assert.equal(requests[0].init.headers['X-User-ID'], '00000000-0000-4000-8000-000000000010');
  assert.equal(requests[0].init.headers['Idempotency-Key'], 'original-key');
  assert.deepEqual(JSON.parse(requests[0].init.body), payload);
  assert.equal(result.expectedReceiveAmount, '500.0001');
});

test('offer creation rejects amounts that cannot be stored exactly before sending', async () => {
  globalThis.fetch = async () => { throw new Error('must not send'); };
  for (const amount of ['1.00001', '1000000000000000', 1]) {
    await assert.rejects(api.createOffer('user', 'key', { ...payload, amount }), (error) => error.status === 400 && !api.uncertainOutcome(error));
  }
});

test('cancellation uses the supplied key and reason and parses the released amount exactly', async () => {
  let request;
  globalThis.fetch = async (url, init) => { request = { url, init }; return new Response('{"offerId":"ae86aa75-1c52-4e1e-a93f-70966bed7714","adminId":"00000000-0000-4000-8000-000000000001","status":"CANCELLED","releasedAmount":12345678901234.1233,"reason":"Operator request","cancelledAt":"2030-01-01T00:00:00Z"}'); };
  const result = await api.cancelOffer('ae86aa75-1c52-4e1e-a93f-70966bed7714', 'cancel-key', 'Operator request');
  assert.equal(request.url, '/api/v1/admin/offers/ae86aa75-1c52-4e1e-a93f-70966bed7714/cancel');
  assert.equal(request.init.headers['Idempotency-Key'], 'cancel-key');
  assert.deepEqual(JSON.parse(request.init.body), { reason: 'Operator request' });
  assert.equal(result.releasedAmount, '12345678901234.1233');
});

test('cancel responses for another offer are treated as unknown results', async () => {
  globalThis.fetch = async () => new Response('{"offerId":"other","adminId":"admin","status":"CANCELLED","releasedAmount":1,"reason":"test","cancelledAt":"2030-01-01T00:00:00Z"}');
  await assert.rejects(api.cancelOffer('expected', 'key', 'test'), (error) => api.uncertainOutcome(error));
});

test('errors retain backend details and ambiguous response statuses require reconciliation', async () => {
  globalThis.fetch = async () => new Response('{"message":"Request validation failed","validationErrors":{"amount":"invalid"}}', { status: 400 });
  await assert.rejects(api.createOffer('user', 'key', payload), (error) => error.status === 400 && error.validationErrors.amount === 'invalid');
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
  const search = { userId: '00000000-0000-4000-8000-000000000010', sourceCurrency: 'NGN', targetCurrency: 'CAD', sendAmount: '12345678901234.1234', size: 20 };
  const first = await api.searchMarketplaceOffers(search);
  const url = new URL(captured[0].url, 'http://localhost');
  assert.equal(url.pathname, '/api/v1/offers/marketplace/cursor');
  assert.equal(url.searchParams.get('fromCurrency'), 'CAD');
  assert.equal(url.searchParams.get('toCurrency'), 'NGN');
  assert.equal(url.searchParams.get('sendAmount'), '12345678901234.1234');
  assert.equal(url.searchParams.get('allowPartial'), 'true');
  assert.equal(captured[0].init.headers['X-User-ID'], search.userId);
  assert.equal(first.content[0].remainingAmount, '12345678901234.1234');
  assert.equal(first.content[0].rate, '0.00000001');
  assert.deepEqual(first.nextCursor, { rate: '0.00000001', createdAt: '2026-01-01T12:00:00+01:00', offerId: 'ae86aa75-1c52-4e1e-a93f-70966bed7714' });
  await api.searchMarketplaceOffers({ ...search, cursor: first.nextCursor });
  const next = new URL(captured[1].url, 'http://localhost').searchParams;
  assert.equal(next.get('afterRate'), '0.00000001');
  assert.equal(next.get('afterCreatedAt'), '2026-01-01T12:00:00+01:00');
  assert.equal(next.get('afterId'), first.nextCursor.offerId);
});

test('marketplace discovery rejects incomplete or invalid input without a request', async () => {
  globalThis.fetch = async () => { throw new Error('must not send'); };
  const valid = { userId: '00000000-0000-4000-8000-000000000010', sourceCurrency: 'NGN', targetCurrency: 'CAD', sendAmount: '1' };
  for (const fields of [{ userId: '' }, { targetCurrency: 'NGN' }, { sendAmount: '0' }, { sendAmount: '1.00001' }, { size: 101 },
    { cursor: { rate: '1', createdAt: '2026-01-01T12:00:00Z' } }]) {
    await assert.rejects(api.searchMarketplaceOffers({ ...valid, ...fields }), (error) => error.status === 400);
  }
});

test('marketplace discovery rejects malformed or mismatched pages rather than hiding errors', async () => {
  const valid = { userId: '00000000-0000-4000-8000-000000000010', sourceCurrency: 'NGN', targetCurrency: 'CAD', sendAmount: '1' };
  for (const body of ['{"content":[]}', '{"content":[],"nextCursor":{}}',
    '{"content":[{"offerId":"ae86aa75-1c52-4e1e-a93f-70966bed7714","fromCurrency":"NGN","toCurrency":"CAD","remainingAmount":1,"rate":1,"status":"OPEN","expiresAt":"2035-01-01T12:00:00Z"}],"nextCursor":null}']) {
    globalThis.fetch = async () => new Response(body);
    await assert.rejects(api.searchMarketplaceOffers(valid), /invalid marketplace/);
  }
  globalThis.fetch = async () => new Response('{"content":[],"nextCursor":null}');
  assert.deepEqual(await api.searchMarketplaceOffers(valid), { content: [], nextCursor: null });
});
