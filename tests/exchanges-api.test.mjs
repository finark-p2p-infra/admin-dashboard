import { test, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const loader = await createServer({
  configFile: false, server: { middlewareMode: true, watch: null, ws: false }, optimizeDeps: { noDiscovery: true },
});
after(() => loader.close());
const api = await loader.ssrLoadModule('/src/features/exchanges/api/exchangesApi.ts');
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const user = '00000000-0000-4000-8000-000000000010';
const offer = '00000000-0000-4000-8000-000000000011';
const id = '00000000-0000-4000-8000-000000000012';
const quote = `{"quoteId":"${id}","sourceCurrency":"CAD","targetCurrency":"NGN","requestedSourceAmount":100.0000,"sourceAmount":70.0000,"targetAmount":12345678901234.1234,"unallocatedSourceAmount":30.0000,"expiresAt":"2035-01-01T12:00:00Z","partialCompletionPossible":false,"legs":[{"offerId":"${offer}","rate":0.00000001,"sourceAmount":70.0000,"targetAmount":12345678901234.1234,"customerFee":{"role":"TAKER","userId":"${user}","feeAmount":0.1234,"feeCurrency":"CAD","deductionSource":"SEND_AMOUNT","feeCalculationId":null,"feeConfigId":null,"feeConfigVersion":1,"totalSendDebitAmount":70.1234,"netReceiveAmount":12345678901234.1234}}]}`;
const result = `{"batchId":"${id}","status":"PENDING","sourceCurrency":"CAD","targetCurrency":"NGN","requestedAmount":100.0000,"allocatedAmount":0.0000,"remainingAmount":100.0000,"legs":[{"matchId":"${id}","offerId":"${offer}","creatorUserId":"${user}","matchedAmount":70.0000,"counterAmount":10.0000,"rate":1.00000000,"status":"QUEUED","transactionId":null}]}`;
const input = {offerIds:[offer], sourceCurrency:'CAD', targetCurrency:'NGN', sourceAmount:'100.0000'};

test('partial quote retains exact decimals and uses selected user and ordered offers', async () => {
  let sent;
  globalThis.fetch = async (url, init) => { sent = { url, init }; return new Response(quote); };
  const value = await api.quoteExchange(user, input);
  assert.equal(sent.url, '/api/v1/exchanges/quote');
  assert.equal(sent.init.headers['X-User-ID'], user);
  assert.deepEqual(JSON.parse(sent.init.body), input);
  assert.equal(value.unallocatedSourceAmount, '30.0000');
  assert.equal(value.targetAmount, '12345678901234.1234');
  assert.equal(value.legs[0].customerFee.feeAmount, '0.1234');
});

test('confirmation replays identical payload and key after uncertain response', async () => {
  const sent = [];
  globalThis.fetch = async (url, init) => { sent.push({url, init}); if (sent.length === 1) throw Error('lost'); return new Response(result, {status:202}); };
  await assert.rejects(api.confirmExchange(user, 'stable-key', id), api.uncertainExchangeOutcome);
  const value = await api.confirmExchange(user, 'stable-key', id);
  assert.deepEqual(sent[0], sent[1]);
  assert.equal(sent[0].init.headers['Idempotency-Key'], 'stable-key');
  assert.equal(value.legs[0].status, 'QUEUED');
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
  await assert.rejects(api.quoteExchange(user, input), /invalid quote/);
  await assert.rejects(api.quoteExchange(user, {...input, offerIds:[offer,offer]}), (e) => e.status === 400);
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
