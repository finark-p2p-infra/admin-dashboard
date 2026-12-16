import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const loader = await createServer({
  configFile: false, server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
});
after(() => loader.close());
const api = await loader.ssrLoadModule('/src/features/exchanges/api/exchangesApi.ts');
const confirmations = await loader.ssrLoadModule('/src/features/exchanges/api/exchangeConfirmations.ts');
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const user = '00000000-0000-4000-8000-000000000010';
const offer = '00000000-0000-4000-8000-000000000011';
const id = '00000000-0000-4000-8000-000000000012';
const quote = `{"quoteId":"${id}","sourceCurrency":"CAD","targetCurrency":"NGN","requestedSourceAmount":100.0000,"sourceAmount":70.0000,"targetAmount":12345678901234.1234,"unallocatedSourceAmount":30.0000,"expiresAt":"2035-01-01T12:00:00Z","partialCompletionPossible":false,"legs":[{"offerId":"${offer}","rate":0.00000001,"sourceAmount":70.0000,"targetAmount":12345678901234.1234,"customerFee":{"role":"TAKER","userId":"${user}","feeAmount":0.1234,"feeCurrency":"CAD","deductionSource":"SEND_AMOUNT","feeCalculationId":null,"feeConfigId":null,"feeConfigVersion":1,"totalSendDebitAmount":70.1234,"netReceiveAmount":12345678901234.1234}}]}`;
const result = `{"batchId":"${id}","status":"PENDING","sourceCurrency":"CAD","targetCurrency":"NGN","requestedAmount":100.0000,"allocatedAmount":0.0000,"remainingAmount":100.0000,"legs":[{"matchId":"${id}","offerId":"${offer}","creatorUserId":"${user}","matchedAmount":70.0000,"counterAmount":10.0000,"rate":1.00000000,"status":"QUEUED","transactionId":null}]}`;
const input = {offerIds:[offer], sourceCurrency:'CAD', targetCurrency:'NGN', sourceAmount:'100.0000'};
const units = { CAD: 2, NGN: 2, JPY: 0, KWD: 3 };

test('quote budgets require active scales, exact minor units and storage fit before sending', async () => {
  const sent = [];
  globalThis.fetch = async (_, init) => {
    const terms = JSON.parse(init.body);
    sent.push(terms);
    return new Response(quote.replaceAll('CAD', terms.sourceCurrency).replace('100.0000', terms.sourceAmount));
  };
  await assert.rejects(api.quoteExchange(user, input), { code: 'INVALID_QUOTE' });
  for (const invalid of [{ sourceCurrency: 'ZZZ' }, { targetCurrency: 'ZZZ' }, { sourceAmount: '1000000000000000' },
    { sourceAmount: '0.0099' }, { sourceCurrency: 'KWD', sourceAmount: '0.009' }, { sourceAmount: 1 }]) {
    await assert.rejects(api.quoteExchange(user, { ...input, ...invalid }, units), { code: 'INVALID_QUOTE' });
  }
  for (const [sourceCurrency, sourceAmount, excess] of [
    ['JPY', '100.00000', '100.1'], ['CAD', '100.12000', '100.121'], ['KWD', '100.12300', '100.1231'],
  ]) {
    await assert.rejects(api.quoteExchange(user, { ...input, sourceCurrency, sourceAmount: excess }, units), { code: 'INVALID_QUOTE' });
    await api.quoteExchange(user, { ...input, sourceCurrency, sourceAmount }, units);
  }
  assert.deepEqual(sent.map(({ sourceAmount }) => sourceAmount), ['100.00000', '100.12000', '100.12300']);
});

test('partial quote retains exact decimals and uses selected user and ordered offers', async () => {
  let sent;
  globalThis.fetch = async (url, init) => { sent = { url, init }; return new Response(quote); };
  const value = await api.quoteExchange(user, input, units);
  assert.equal(sent.url, '/api/v1/exchanges/quote');
  assert.equal(sent.init.headers['X-User-ID'], user);
  assert.deepEqual(JSON.parse(sent.init.body), input);
  assert.equal(value.unallocatedSourceAmount, '30.0000');
  assert.equal(value.targetAmount, '12345678901234.1234');
  assert.equal(value.legs[0].customerFee.feeAmount, '0.1234');
});

test('quote keeps Matching’s original principal, unused change, rate, locked fee and net receipt', async () => {
  const terms = { ...input, sourceCurrency: 'NGN', targetCurrency: 'CAD', sourceAmount: '20000.000000' };
  const receipt = `{"quoteId":"${id}","sourceCurrency":"NGN","targetCurrency":"CAD","requestedSourceAmount":20000.0000,
    "sourceAmount":19994.3800,"targetAmount":18.9700,"unallocatedSourceAmount":5.6200,
    "expiresAt":"2035-01-01T12:00:00Z","partialCompletionPossible":false,
    "legs":[{"offerId":"${offer}","rate":1054.00000000,"sourceAmount":19994.38,"targetAmount":18.97,
    "customerFee":{"role":"MATCHER","userId":"${user}","feeAmount":0.38,"feeCurrency":"CAD","deductionSource":"RECEIVE",
    "feeCalculationId":null,"feeConfigId":null,"feeConfigVersion":1,"totalSendDebitAmount":19994.3800,"netReceiveAmount":18.59}}]}`;
  globalThis.fetch = async () => new Response(receipt);
  const value = await api.quoteExchange(user, terms, units);
  assert.equal(value.requestedSourceAmount, '20000.0000');
  assert.equal(value.sourceAmount, '19994.3800');
  assert.equal(value.targetAmount, '18.9700');
  assert.equal(value.unallocatedSourceAmount, '5.6200');
  assert.equal(value.legs[0].rate, '1054.00000000');
  assert.equal(value.legs[0].customerFee.totalSendDebitAmount, '19994.3800');
  assert.equal(value.legs[0].customerFee.netReceiveAmount, '18.59');
  globalThis.fetch = async () => new Response(receipt.replace('0.38,', '0.00,').replace('18.59', '18.97'));
  assert.equal((await api.quoteExchange(user, terms, units)).legs[0].customerFee.feeAmount, '0.00');
  globalThis.fetch = async () => new Response(receipt.replace('20000.0000', '20000.0001'));
  await assert.rejects(api.quoteExchange(user, terms, units), /invalid quote/);
});

test('confirmation replays identical payload and key after uncertain response', async () => {
  const sent = [];
  globalThis.fetch = async (url, init) => { sent.push({url, init}); if (sent.length === 1) throw Error('lost'); return new Response(result, {status:202}); };
  await assert.rejects(api.confirmExchange(user, 'stable-key', id), api.uncertainExchangeOutcome);
  const value = await api.confirmExchange(user, 'stable-key', id);
  const traces = sent.map(({ init }) => init.headers['X-Correlation-ID']);
  assert.ok(traces.every(trace => /^[0-9a-f-]{36}$/i.test(trace)));
  assert.notEqual(traces[0], traces[1]);
  for (const { init } of sent) delete init.headers['X-Correlation-ID'];
  assert.deepEqual(sent[0], sent[1]);
  assert.equal(sent[0].init.headers['Idempotency-Key'], 'stable-key');
  assert.equal(value.legs[0].status, 'QUEUED');
});

test('only an unused expiry for the submitted quote on the confirmation endpoint is definitive', async () => {
  const expired = { status: 409, errorCode: 'QUOTE_EXPIRED_UNUSED', quoteId: id };
  for (const [status, body] of [
    [409, {}], [409, { ...expired, errorCode: undefined, code: expired.errorCode }],
    [409, { ...expired, code: 'KEY_CONFLICT' }], [409, { ...expired, quoteId: offer }],
    [409, { ...expired, quoteId: null }], [409, { ...expired, batchId: offer }],
    [409, { ...expired, error: { batchId: offer } }],
    [409, { ...expired, status: 400 }], [409, { ...expired, status: undefined }],
    [400, expired], [503, expired],
  ]) {
    globalThis.fetch = async () => Response.json({ ...body, message: 'Quote has expired; request a new quote' },
      { status, headers: { 'X-Correlation-ID': user } });
    await assert.rejects(api.confirmExchange(user, 'key', id), error => {
      assert.ok(api.uncertainExchangeOutcome(error));
      assert.match(error.message, new RegExp(`Reference ${user}`));
      assert.doesNotMatch(error.message, /expired|new quote/);
      return true;
    });
  }
  globalThis.fetch = async () => Response.json(expired, { status: 409 });
  await assert.rejects(api.quoteExchange(user, input, units), api.uncertainExchangeOutcome);
});

/** Keep replay evidence isolated from the real browser and verify the exact serialized identity. */
function confirmationStorage(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const entries = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  return entries;
}

test('unproven first and replay outcomes retain the same identity until an explicit verified expiry', async t => {
  const storage = confirmationStorage(t);
  const slot = 'p2p-exchange-confirmation-v2:' + id;
  const key = 'aabbccdd-aabb-4000-8000-000000000000';
  const saved = { userId: user, quoteId: id, key };
  const expiry = { status: 409, errorCode: 'QUOTE_EXPIRED_UNUSED', quoteId: id };
  const refused = { status: 422, errorCode: 'RECEIVING_WALLET_INELIGIBLE', currency: 'CAD' };
  const calls = [];
  t.mock.method(console, 'warn', () => {});
  for (const [status, body] of [
    [404, ''], [404, { status: 404, error: 'Not Found', path: '/api/v1/exchanges' }],
    [400, {}], [401, {}], [403, {}], [408, {}], [429, {}], [500, {}],
    ...['409.00000000000001', '409.0', '4.09e2'].map(token => [409, JSON.stringify(expiry).replace('409', token)]),
    [409, '{'], [409, { ...expiry, status: '409' }], [409, { ...expiry, quoteId: offer }],
    [409, { ...expiry, code: expiry.errorCode }], [409, { ...expiry, batchId: offer }],
    [409, '{"quote\\u0049d":"' + offer + '",' + JSON.stringify(expiry).slice(1)],
    [409, '{"status":400,' + JSON.stringify(expiry).slice(1)],
    [422, '{"errorCode":"UNKNOWN",' + JSON.stringify(refused).slice(1)],
    [422, { ...refused, code: 'OTHER' }], [422, { ...refused, batchId: id }], [422, { ...refused, offerId: key }],
    [null, new TypeError('private-provider-failure')], [null, new DOMException('private-timeout', 'TimeoutError')],
  ]) {
    storage.clear();
    calls.length = 0;
    globalThis.fetch = async (_path, init) => {
      calls.push(init);
      if (body instanceof Error) throw body;
      const text = typeof body === 'string' ? body : JSON.stringify({ ...body, message: 'private-' + key });
      return new Response(text, { status, headers: { 'X-Correlation-ID': key } });
    };
    const first = await confirmations.submitExchangeConfirmation(user, id, key);
    assert.equal(calls.length, 1);
    assert.equal(storage.get(slot), JSON.stringify(saved));
    const replay = await confirmations.resumeExchangeConfirmation(saved);
    assert.equal(calls.length, 2);
    assert.equal(storage.get(slot), JSON.stringify(saved));
    for (const [index, outcome] of [first, replay].entries()) {
      assert.equal(outcome.kind, 'uncertain');
      assert.match(outcome.message, /outcome unknown/);
      assert.ok(outcome.message.includes('Reference ' + calls[index].headers['X-Correlation-ID']));
      assert.doesNotMatch(outcome.message, /private|declined|expired|aabbccdd/i);
      assert.equal(calls[index].headers['Idempotency-Key'], key);
      assert.equal(calls[index].body, JSON.stringify({ quoteId: id }));
    }
  }
  globalThis.fetch = async () => Response.json(refused, { status: 422, headers: { 'X-Correlation-ID': user } });
  const uncertain = await confirmations.resumeExchangeConfirmation(saved);
  assert.equal(uncertain.kind, 'uncertain');
  assert.doesNotMatch(uncertain.message, /declined/);
  assert.ok(uncertain.message.includes('Reference ' + user));
  assert.equal(storage.get(slot), JSON.stringify(saved));
  globalThis.fetch = async () => Response.json(expiry, { status: 409 });
  assert.equal((await confirmations.resumeExchangeConfirmation(saved)).kind, 'rejected');
  assert.equal(storage.has(slot), false);
});

test('quote and status errors exclude private service details and keep the support reference', async () => {
  globalThis.fetch = async () => Response.json({ status: 400, message: 'private-provider-failure' },
    { status: 400, headers: { 'X-Correlation-ID': id } });
  for (const send of [() => api.quoteExchange(user, input, units), () => api.getExchange(user, id)]) {
    await assert.rejects(send, error => {
      assert.doesNotMatch(error.message, /private-provider-failure/);
      assert.ok(error.message.includes('Reference ' + id));
      return true;
    });
  }
});

test('quote refusals identify the customer currency or affected offer without disclosing provider messages', async () => {
  for (const refusal of [
    { status: 422, errorCode: 'RECEIVING_WALLET_INELIGIBLE', currency: 'NGN', offerId: null },
    { status: 503, errorCode: 'RECEIVING_WALLET_UNVERIFIED', currency: 'CAD', offerId: offer },
  ]) {
    globalThis.fetch = async () => Response.json({ ...refusal, message: 'Private maker details' },
      { status: refusal.status, headers: { 'X-Correlation-ID': id } });
    await assert.rejects(api.quoteExchange(user, input, units), (error) => {
      assert.equal(api.uncertainExchangeOutcome(error), false);
      assert.equal(error.code, refusal.errorCode);
      assert.match(error.message, refusal.offerId ? /could not verify the CAD receiving wallet/ : /needs an active NGN receiving wallet/);
      if (refusal.offerId) assert.ok(error.message.includes(offer));
      assert.match(error.message, new RegExp(`Reference ${id}`));
      assert.doesNotMatch(error.message, /Private maker details/);
      return true;
    });
  }
});

test('malformed, conflicting and unrelated responses cannot prove a wallet refusal on confirmation', async () => {
  const blocked = { status: 503, errorCode: 'RECEIVING_WALLET_UNVERIFIED', currency: 'NGN' };
  for (const [status, body] of [[503, {}], [503, { ...blocked, currency: 'invalid' }],
    [503, { ...blocked, offerId: 'private' }], [503, { ...blocked, status: 422 }],
    [422, { ...blocked, status: 422 }], [503, { ...blocked, errorCode: 'RECEIVING_WALLET_INELIGIBLE' }]]) {
    let reference;
    globalThis.fetch = async (_path, init) => {
      reference = init.headers['X-Correlation-ID'];
      return Response.json({ ...body, message: 'private' }, { status, headers: { 'X-Correlation-ID': 'private' } });
    };
    await assert.rejects(api.confirmExchange(user, 'stable-key', id), (error) => {
      assert.ok(api.uncertainExchangeOutcome(error));
      assert.ok(error.message.includes(reference));
      assert.doesNotMatch(error.message, /private|declined/);
      return true;
    });
  }
});

test('status lookup retains identity and rejects mismatched exchange IDs', async () => {
  let sent;
  globalThis.fetch = async (url, init) => { sent = {url, init}; return new Response(result); };
  await api.getExchange(user, id);
  assert.equal(sent.url, `/api/v1/exchanges/${id}`);
  assert.equal(sent.init.headers['X-User-ID'], user);
  await assert.rejects(api.getExchange(user, offer), /invalid exchange/);
});

test('malformed quotes and invalid user input cannot look successful', async () => {
  globalThis.fetch = async () => new Response(quote.replace(`"userId":"${user}"`, `"userId":"${offer}"`));
  await assert.rejects(api.quoteExchange(user, input, units), /invalid quote/);
  await assert.rejects(api.quoteExchange(user, {...input, offerIds:[offer,offer]}, units), (e) => e.status === 400);
});

const recovered = {
  ...JSON.parse(result), currentOutcome: 'UNMATCHED', requestCoverage: 'UNMATCHED',
  amounts: {
    sourceCurrency: 'CAD', targetCurrency: 'NGN', requestedSourceAmount: '1000000.0000', quotedSourceAmount: '999999.9450',
    quotedTargetAmount: '100.0000', settledSourceAmount: '0', settledTargetAmount: '0', unquotedSourceAmount: '0.0550',
    unsettledSourceAmount: '999999.9450', unfulfilledSourceAmount: '1000000.0000', remainingTargetAmount: '100.0000',
  },
  legs: [{ ...JSON.parse(result).legs[0], status: 'REQUIRES_REVIEW', recoveryOutcome: 'FUNDS_RETURNED',
    matchedAmount: '100.0000', counterAmount: '999999.9450' }],
};

test('a recovered single-offer exchange preserves legacy 202 and exact current facts on replay and GET', async () => {
  const raw = JSON.stringify(recovered).replace('"0.0550"', '0.0550');
  globalThis.fetch = async (_url, init) => new Response(raw, { status: init.method === 'POST' ? 202 : 200 });
  const confirmed = await api.confirmExchange(user, 'stable-key', id);
  assert.equal(confirmed.status, 'PENDING');
  assert.equal(confirmed.currentOutcome, 'UNMATCHED');
  assert.equal(confirmed.legs[0].recoveryOutcome, 'FUNDS_RETURNED');
  assert.equal(confirmed.amounts.unquotedSourceAmount, '0.0550');
  assert.deepEqual(await api.getExchange(user, id), confirmed);
  assert.deepEqual(await api.confirmExchange(user, 'stable-key', id), confirmed);
});

test('a malformed enhanced confirmation stays uncertain and cannot be presented as settled', async () => {
  for (const change of [{ currentOutcome: 'UNKNOWN' }, { requestCoverage: 'FUNDS_RETURNED' },
    { amounts: { ...recovered.amounts, targetCurrency: 'CAD' } },
    { amounts: { ...recovered.amounts, unsettledSourceAmount: 'invalid' } },
    { amounts: { ...recovered.amounts, unquotedSourceAmount: null } },
    { legs: [{ ...recovered.legs[0], resolution: 'NO_FUNDS_RESERVED' }] },
    { legs: [{ ...recovered.legs[0], status: 'SETTLED' }] },
    { legs: [{ ...recovered.legs[0], status: 'SKIPPED' }] },
    { legs: [{ ...recovered.legs[0], recoveryOutcome: 'SETTLEMENT_VERIFIED' }] },
    { legs: [{ ...recovered.legs[0], recoveryOutcome: 'MIXED_RECOVERY' }] }]) {
    globalThis.fetch = async () => Response.json({ ...recovered, ...change });
    await assert.rejects(api.confirmExchange(user, 'stable-key', id), api.uncertainExchangeOutcome);
    await assert.rejects(api.getExchange(user, id), /invalid exchange/);
  }
});

test('a mismatched receipt or batch never replaces an accepted confirmation', async t => {
  const storage = confirmationStorage(t);
  const slot = 'p2p-exchange-confirmation-v2:' + id;
  const saved = { userId: user, quoteId: id, batchId: id, key: 'original-key' };
  storage.set(slot, JSON.stringify(saved));
  const final = result.replace('PENDING', 'SETTLED');
  for (const [status, body] of [[202, final], [201, result], [201, final.replace(id, offer)],
    [201, '{"status":"PENDING",' + final.slice(1)]]) {
    globalThis.fetch = async () => new Response(body, { status });
    const outcome = await confirmations.resumeExchangeConfirmation(saved);
    assert.equal(outcome.kind, 'uncertain');
    assert.match(outcome.message, /Reference /);
    assert.equal(storage.get(slot), JSON.stringify(saved));
  }
});
