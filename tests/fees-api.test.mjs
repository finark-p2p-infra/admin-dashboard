import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadApi } from './load-api.mjs';

const api = await loadApi('fees/api/feesApi');
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

const configuration = '{"id":"a3f2b98e-4ca4-4e23-912a-4f0eb11392ca","feeType":"TRANSACTION_FEE","calculationMethod":"FLAT","currency":"CAD","value":1234567890123.123456,"minFee":0.000001,"maxFee":null,"deductionSide":"TARGET","deductionSource":"AVAILABLE","status":"DRAFT","effectiveFrom":"2030-01-01T00:00:00Z","effectiveTo":null,"version":2}';

/** Build a JSON response using the Fee service's nested page metadata. */
function pageResponse(content, page = '{"size":20,"number":0,"totalElements":1,"totalPages":1}') {
  return new Response(`{"content":[${content}],"page":${page}}`, { status: 200, headers: { 'content-type': 'application/json' } });
}

test('lossless parsing preserves exact numbers and does not alter strings or escapes', () => {
  const parsed = api.parseLosslessJson('{"n":1234567890123.123456,"tiny":-0.000001,"quoted":"\\\"123\\\"","exponent":1e-8,"items":[0,true,null]}');
  assert.deepEqual(parsed, { n: '1234567890123.123456', tiny: '-0.000001', quoted: '"123"', exponent: '1e-8', items: ['0', true, null] });
});

test('configuration list forwards filters and retains decimal precision', async () => {
  let url;
  globalThis.fetch = async (input) => { url = input; return pageResponse(configuration); };
  const result = await api.listFeeConfigs({ feeType: 'Transaction', status: 'Draft', currency: 'CAD', page: 0 });
  assert.match(url, /feeType=TRANSACTION_FEE/);
  assert.match(url, /status=DRAFT/);
  assert.equal(result.totalElements, 1);
  assert.equal(result.content[0].value, '1234567890123.123456');
  assert.equal(result.content[0].minFee, '0.000001');
  assert.equal(result.content[0].feeCurrency, 'Receiving currency');
  assert.equal(result.content[0].collection, 'Available wallet balance');
});

test('incomplete pagination cannot be mistaken for a complete reconciliation', async () => {
  for (const page of ['{}', '{"number":null,"size":20,"totalElements":0,"totalPages":0}', '{"number":0,"size":20,"totalElements":2,"totalPages":0}']) {
    globalThis.fetch = async () => pageResponse('', page);
    await assert.rejects(api.listFeeConfigs({}), /invalid pagination/i);
  }
});

test('draft creation submits exact decimal strings and correct transaction collection', async () => {
  let request;
  globalThis.fetch = async (url, init) => { request = { url, init }; return new Response(configuration, { status: 201 }); };
  await api.createFeeConfig({ type: 'Transaction', method: 'Flat', currency: 'CAD', value: '1234567890123.123456',
    minFee: '0.000001', collection: 'Available wallet balance', feeCurrency: 'Receiving currency',
    status: 'Draft', effectiveFrom: '2030-01-01T00:00:00Z' });
  assert.equal(request.url, '/api/v1/admin/fees/configs');
  assert.deepEqual(JSON.parse(request.init.body), { feeType: 'TRANSACTION_FEE', calculationMethod: 'FLAT', currency: 'CAD',
    value: '1234567890123.123456', minFee: '0.000001', maxFee: null, deductionSide: 'TARGET',
    deductionSource: 'AVAILABLE', effectiveFrom: '2030-01-01T00:00:00Z', effectiveTo: null, status: 'DRAFT' });
});

test('unconfigured local identity is definitive but network and server failures are uncertain', () => {
  assert.equal(api.uncertainFeeWrite(new api.FeeApiError('not sent', 503, 'ADMIN_IDENTITY_NOT_CONFIGURED')), false);
  for (const status of [undefined, 408, 429, 500, 503]) assert.equal(api.uncertainFeeWrite(new api.FeeApiError('unknown', status)), true);
  assert.equal(api.uncertainFeeWrite(new api.FeeApiError('invalid', 400)), false);
});

test('history uses exact reference and preserves participant and fee details', async () => {
  let url;
  globalThis.fetch = async (input) => { url = input; return pageResponse('{"feeCalculationId":"calc","referenceId":"ref","referenceType":"TRANSACTION_PARTICIPANT","feeType":"TRANSACTION_FEE","context":"SETTLEMENT","sourceCurrency":"CAD","targetCurrency":"NGN","grossAmount":1234567890123.123456,"feeAmount":0.000001,"feeCurrency":"CAD","netAmount":1234567890123.123456,"totalDebitAmount":1234567890123.123457,"exchangeRate":1.12345678,"feeConfigId":"config","feeConfigVersion":1,"status":"LOCKED","calculatedAt":"2030-01-01T00:00:00Z","payerUserId":"payer","participantRole":"CREATOR"}'); };
  const result = await api.listFeeCalculations('ref', 'TRANSACTION_PARTICIPANT');
  assert.match(url, /referenceType=TRANSACTION_PARTICIPANT/);
  assert.equal(result.content[0].payerUserId, 'payer');
  assert.equal(result.content[0].participantRole, 'CREATOR');
  assert.equal(result.content[0].totalDebitAmount, '1234567890123.123457');
  assert.equal(result.content[0].feeConfigVersion, 1);
});

test('an exact fee conflict is public, route failures keep activation pending, and raw diagnostic text stays private', async () => {
  const version = 'Fee configuration version already exists. Refresh configurations before retrying.';
  for (const [status, payload, uncertain] of [
    [409, { code: 'CONFLICT', message: version }, false],
    [404, { status: 404, message: 'stacktrace' }, true],
    [500, { code: 'CONFLICT', message: 'stacktrace' }, true],
    [400, { message: ['stacktrace'] }, true],
  ]) {
    globalThis.fetch = async () => Response.json(payload, { status });
    await assert.rejects(api.activateFeeConfig('id'), error => {
      assert.equal(api.uncertainFeeWrite(error), uncertain);
      assert.equal(error.message.includes(version), !uncertain);
      assert.match(error.message, /Reference /);
      assert.doesNotMatch(error.message, /stacktrace/);
      return true;
    });
  }
});

test('activation stays unconfirmed for a draft, another configuration or a pending receipt', async () => {
  const draft = JSON.parse(configuration);
  const activated = { ...draft, status: 'ACTIVE' };
  for (const [status, body] of [[200, draft], [200, { ...activated, id: 'other' }], [202, activated]]) {
    globalThis.fetch = async () => Response.json(body, { status });
    await assert.rejects(api.activateFeeConfig(draft.id), error =>
      api.uncertainFeeWrite(error) && error.message.includes('Reference '));
  }
  globalThis.fetch = async () => Response.json(activated);
  assert.equal((await api.activateFeeConfig(draft.id)).status, 'Active');
});
