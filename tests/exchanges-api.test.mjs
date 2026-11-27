import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/features/exchanges/api/exchangesApi.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const api = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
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
