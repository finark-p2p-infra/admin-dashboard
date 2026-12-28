import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadApi } from './load-api.mjs';

const api = await loadApi('fees/api/feesApi');
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

const configuration = '{"id":"a3f2b98e-4ca4-4e23-912a-4f0eb11392ca","feeType":"TRANSACTION_FEE","calculationMethod":"FLAT","currency":"CAD","value":1234567890123.123456,"minFee":0.000001,"maxFee":null,"deductionSide":"TARGET","deductionSource":"AVAILABLE","status":"DRAFT","effectiveFrom":"2030-01-01T00:00:00Z","effectiveTo":null,"version":2}';

const input = { type: 'Offer creator', method: 'Percentage', currency: 'CAD', value: '120',
  maxFee: '10.00', effectiveFrom: '2030-01-01T00:00:00Z', status: 'Draft' };
const id = 'a3f2b98e-4ca4-4e23-912a-4f0eb11392ca';
const zero = { ...input, id, value: '0', version: 2 };
const draft = { id, feeType: 'OFFER_CREATOR_FEE', calculationMethod: 'PERCENTAGE', currency: 'CAD', value: '0.000000',
  maxFee: '10.000000', minFee: null, deductionSource: 'RECEIVE', deductionSide: 'TARGET', effectiveFrom: input.effectiveFrom,
  effectiveTo: null, status: 'DRAFT', version: 2 };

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

test('an exchange role lookup rejects another role, currency or deduction method', async () => {
  const filters = { feeType: 'Matcher', currency: 'CAD', status: 'Draft' };
  for (const change of [{ feeType: 'OFFER_CREATOR_FEE' }, { currency: 'NGN' }, { deductionSide: 'SOURCE' },
    { deductionSource: null }, { status: 'ACTIVE' }, { version: 0 }]) {
    globalThis.fetch = async () => pageResponse(JSON.stringify({ ...draft, feeType: 'MATCHER_FEE', ...change }));
    await assert.rejects(api.listFeeConfigs(filters), api.FeeApiError);
  }
  globalThis.fetch = async url => {
    assert.match(url, /feeType=MATCHER_FEE/);
    assert.match(url, /currency=CAD/);
    return pageResponse(JSON.stringify({ ...draft, feeType: 'MATCHER_FEE' }));
  };
  assert.equal((await api.listFeeConfigs(filters)).content[0].type, 'Matcher');
});

test('incomplete pagination cannot be mistaken for a complete reconciliation', async () => {
  for (const page of ['{}', '{"number":null,"size":20,"totalElements":0,"totalPages":0}', '{"number":0,"size":20,"totalElements":2,"totalPages":0}']) {
    globalThis.fetch = async () => pageResponse('', page);
    await assert.rejects(api.listFeeConfigs({}), /invalid pagination/i);
  }
});

test('draft creation separates exchange roles from currency-specific source rules and preserves precise values', async () => {
  for (const [type, feeType] of [['Offer creator', 'OFFER_CREATOR_FEE'], ['Matcher', 'MATCHER_FEE'],
    ['Transfer', 'TRANSFER_FEE'], ['Deposit', 'DEPOSIT_FEE'], ['Withdrawal', 'WITHDRAWAL_FEE']]) {
    const role = type === 'Offer creator' || type === 'Matcher';
    const proposal = { ...input, type, value: '9007199254740.123456', minFee: '0.01' };
    const expected = { feeType, calculationMethod: 'PERCENTAGE', currency: 'CAD', value: proposal.value,
      minFee: '0.01', maxFee: '10.00', deductionSide: role ? 'TARGET' : 'SOURCE',
      deductionSource: role ? 'RECEIVE' : null, effectiveFrom: input.effectiveFrom, effectiveTo: null, status: 'DRAFT' };
    let request;
    globalThis.fetch = async (url, init) => {
      request = { url, init };
      return Response.json({ id, version: 2, ...expected }, { status: 201 });
    };
    const result = await api.createFeeConfig(proposal, 2);
    assert.equal(request.url, '/api/v1/admin/fees/configs');
    assert.equal(request.init.method, 'POST');
    assert.equal(request.init.headers['X-Admin-User-Id'], undefined);
    assert.deepEqual(JSON.parse(request.init.body), expected);
    assert.equal(result.type, type);
    assert.equal(result.version, 2);
    assert.equal(result.value, proposal.value);
  }
});

test('draft preview uses the exact proposed configuration, a numeric gross and no write or participant identity', async () => {
  const requests = [];
  const response = '{"currency":"CAD","grossAmount":9007199254740.12,"feeAmount":10.00,"netAmount":9007199254730.12,"activationSupported":false}';
  globalThis.fetch = async (url, init) => {
    requests.push({ url, init });
    return url.endsWith('/preview') ? new Response(response)
      : Response.json({ id, version: 2, ...JSON.parse(init.body) }, { status: 201 });
  };
  const result = await api.previewFeeConfig(input, '009007199254740.12', 2);
  assert.deepEqual(result, { currency: 'CAD', grossAmount: '9007199254740.12', feeAmount: '10.00',
    netAmount: '9007199254730.12', activationSupported: false });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, '/api/v1/admin/fees/configs/preview');
  assert.equal(requests[0].init.method, 'POST');
  assert.match(requests[0].init.body, /"grossAmount":9007199254740\.12}/);
  assert.deepEqual(Object.keys(requests[0].init.headers).sort(), ['Content-Type', 'X-Correlation-ID']);
  await api.createFeeConfig(input, 2);
  assert.deepEqual(JSON.parse(requests[0].init.body).config, JSON.parse(requests[1].init.body));
});

test('positive net, capped rates and exact gross are required for a usable preview', async () => {
  const receipt = { currency: 'CAD', grossAmount: 100, feeAmount: 10, netAmount: 90, activationSupported: true };
  globalThis.fetch = async () => Response.json(receipt);
  const deposit = { ...input, type: 'Deposit' };
  assert.equal((await api.previewFeeConfig(deposit, '100', 2)).netAmount, '90');
  for (const changes of [{ feeAmount: 100, netAmount: 0 }, { grossAmount: 110, netAmount: 100 },
    { feeAmount: 9.999, netAmount: 90.001 }, { currency: 'NGN' }, { activationSupported: 'true' },
    { feeAmount: null }, { netAmount: 91 }]) {
    globalThis.fetch = async () => Response.json({ ...receipt, ...changes });
    await assert.rejects(api.previewFeeConfig(deposit, '100', 2), /unavailable.*Reference/);
  }
  globalThis.fetch = async () => Response.json({ code: 'BAD_REQUEST', message: 'Fee must leave a positive net amount' }, { status: 400 });
  await assert.rejects(api.previewFeeConfig(deposit, '10', 2), /positive net amount.*Reference/);
});

test('activate each role and ordinary transfers at a paid price and then zero', async () => {
  for (const [type, feeType] of [['Offer creator', 'OFFER_CREATOR_FEE'], ['Matcher', 'MATCHER_FEE'], ['Transfer', 'TRANSFER_FEE']]) {
    for (const value of ['1.000001', '0']) {
      const config = { ...zero, type, value };
      globalThis.fetch = async (path, init) => {
        assert.equal(path, '/api/v1/admin/fees/configs/' + id + '/activate');
        assert.equal(init.method, 'PATCH');
        return Response.json({ ...draft, feeType, value, status: 'ACTIVE',
          ...(type === 'Transfer' && { deductionSide: 'SOURCE', deductionSource: null }) });
      };
      assert.equal((await api.activateFeeConfig(config)).value, value);
    }
  }
});

test('historical or malformed rules never reach the network', async () => {
  let called = false;
  globalThis.fetch = async () => { called = true; };
  await assert.rejects(api.activateFeeConfig({ ...zero, value: '0.0000001' }), { status: 400 });
  await assert.rejects(api.activateFeeConfig({ ...zero, type: 'Transaction' }), /read-only/);
  for (const change of [{ type: 'Transaction' }, { effectiveFrom: '2001-01-01T00:00:00Z' },
    { value: '0', minFee: '0.01' }, { value: '1.234', method: 'Flat' }, { minFee: '0.001' }, { value: '1.0000001' }]) {
    await assert.rejects(api.createFeeConfig({ ...input, ...change }, 2), { status: 400 });
    await assert.rejects(api.previewFeeConfig({ ...input, ...change }, '100', 2), { status: 400 });
  }
  for (const gross of ['-1', '0', '10.123', '1e2', '1,"amount":2']) {
    await assert.rejects(api.previewFeeConfig(input, gross, 2), { status: 400 });
  }
  assert.equal(called, false);
});

test('a different role, amount or calculation method keeps an interrupted write open for reconciliation', async () => {
  for (const change of [{ feeType: 'MATCHER_FEE' }, { value: '1' }, { calculationMethod: 'FLAT' },
    { version: null }, { deductionSource: 'AVAILABLE' }, { maxFee: null }, { currency: 'NGN' }]) {
    globalThis.fetch = async () => Response.json({ ...draft, value: '120', ...change }, { status: 201 });
    await assert.rejects(api.createFeeConfig(input, 2), error => api.uncertainFeeWrite(error) && error.message.includes('Reference '));
  }
});

test('unconfigured local identity is definitive but network and server failures are uncertain', () => {
  assert.equal(api.uncertainFeeWrite(new api.FeeApiError('not sent', 503, 'ADMIN_IDENTITY_NOT_CONFIGURED')), false);
  for (const status of [undefined, 408, 429, 500, 503]) assert.equal(api.uncertainFeeWrite(new api.FeeApiError('unknown', status)), true);
  assert.equal(api.uncertainFeeWrite(new api.FeeApiError('invalid', 400)), false);
});

const historyGrant = ['fee.history.read'];
const historyType = 'TRANSACTION_PARTICIPANT';
const historyRow = {
  feeCalculationId: '00000000-0000-4000-8000-000000000001', referenceId: id, referenceType: historyType,
  feeType: 'TRANSACTION_FEE', context: 'SETTLEMENT', sourceCurrency: 'CAD', targetCurrency: 'NGN',
  grossAmount: '1234567890123.123456', feeAmount: '0.000001', feeCurrency: 'CAD', netAmount: '1234567890123.123456',
  totalDebitAmount: '1234567890123.123457', exchangeRate: '1.12345678', feeConfigId: id, feeConfigVersion: 1,
  status: 'LOCKED', calculatedAt: '2030-01-01T00:00:00Z', payerUserId: id, participantRole: 'CREATOR',
};

test('history sends only the session GET and preserves the original decimal tokens, pagination and selection', async () => {
  let url, init;
  globalThis.fetch = async (input, options) => {
    url = input;
    init = options;
    const raw = JSON.stringify(historyRow).replace(/"(\d+\.\d+)"/g, '$1');
    return pageResponse(raw, '{"size":20,"number":1,"totalElements":21,"totalPages":2}');
  };
  const result = await api.listFeeCalculations(id, historyType, 1, historyGrant);
  assert.equal(url, '/api/v1/admin/fees/calculations?referenceId=' + id +
    '&referenceType=TRANSACTION_PARTICIPANT&page=1&size=20&sort=calculatedAt%2Cdesc');
  assert.equal(init.method, 'GET');
  assert.equal(init.credentials, 'same-origin');
  assert.equal(init.mode, 'same-origin');
  assert.equal(init.cache, 'no-store');
  assert.equal(init.redirect, 'error');
  assert.deepEqual(Object.keys(init.headers).sort(), ['Accept', 'X-Correlation-ID']);
  assert.deepEqual(result.content, [historyRow]);
  assert.equal(result.totalPages, 2);
});

test('history refuses ungranted prefetch and bad selectors without a request', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return pageResponse(''); };
  for (const grant of [[], ['FINANCE_ADMIN'], ['fee.history.read.all']]) {
    await assert.rejects(api.listFeeCalculations(id, historyType, 0, grant), { status: 403 });
  }
  for (const [ref, type, page] of [['invalid', historyType, 0], [id, 'OTHER', 0], [id, historyType, -1]]) {
    await assert.rejects(api.listFeeCalculations(ref, type, page, historyGrant), { status: 400 });
  }
  assert.equal(calls, 0);
});

test('empty and nullable legacy pages retain their semantics, mismatched or invalid evidence stays hidden', async () => {
  globalThis.fetch = async () => pageResponse('', '{"size":20,"number":0,"totalElements":0,"totalPages":0}');
  assert.deepEqual((await api.listFeeCalculations(id, historyType, 0, historyGrant)).content, []);
  const legacy = { ...historyRow, referenceType: 'TRANSFER', payerUserId: null, participantRole: null,
    exchangeRate: null, feeConfigId: null, feeConfigVersion: null, feeCurrency: null, totalDebitAmount: null };
  globalThis.fetch = async () => pageResponse(JSON.stringify(legacy));
  assert.deepEqual((await api.listFeeCalculations(id, 'TRANSFER', 0, historyGrant)).content, [legacy]);
  for (const fields of [{ referenceId: historyRow.feeCalculationId }, { referenceType: 'TRANSFER' },
    { feeAmount: 'private' }, { grossAmount: null }, { participantRole: 'OTHER' }, { feeConfigVersion: 1.5 }]) {
    globalThis.fetch = async () => pageResponse(JSON.stringify({ ...historyRow, ...fields }));
    await assert.rejects(api.listFeeCalculations(id, historyType, 0, historyGrant), /temporarily unavailable/);
  }
  await assert.rejects(api.listFeeCalculations(id, historyType, 1, historyGrant), /temporarily unavailable/);
});

test('history errors never echo the selector, diagnostic payload or arbitrary response data', async () => {
  for (const [status, guidance] of [[400, 'Check the reference'], [401, 'Sign in again'], [403, 'permission'],
    [503, 'temporarily unavailable'], [200, 'temporarily unavailable']]) {
    globalThis.fetch = async () => Response.json({ code: 'private-marker', message: id }, { status });
    await assert.rejects(api.listFeeCalculations(id, historyType, 0, historyGrant), error => {
      assert.ok(error.message.includes(guidance));
      assert.doesNotMatch(JSON.stringify(error), /private-marker|a3f2b98e/);
      return true;
    });
  }
});

test('a late history response cannot resolve after cancellation even if the transport ignores abort', async () => {
  const controller = new AbortController();
  let finish;
  globalThis.fetch = (_, init) => new Promise(resolve => {
    finish = () => {
      assert.ok(init.signal.aborted);
      resolve(pageResponse(JSON.stringify(historyRow)));
    };
  });
  const pending = api.listFeeCalculations(id, historyType, 0, historyGrant, controller.signal);
  controller.abort();
  finish();
  await assert.rejects(pending, { name: 'AbortError' });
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
    await assert.rejects(api.activateFeeConfig(zero), error => {
      assert.equal(api.uncertainFeeWrite(error), uncertain);
      assert.equal(error.message.includes(version), !uncertain);
      assert.match(error.message, /Reference /);
      assert.doesNotMatch(error.message, /stacktrace/);
      return true;
    });
  }
});

test('activation stays unconfirmed for a draft, another configuration or a pending receipt', async () => {
  const activated = { ...draft, status: 'ACTIVE' };
  for (const [status, body] of [[200, draft], [200, { ...activated, id: 'other' }], [200, { ...activated, version: 3 }], [202, activated]]) {
    globalThis.fetch = async () => Response.json(body, { status });
    await assert.rejects(api.activateFeeConfig(zero), error =>
      api.uncertainFeeWrite(error) && error.message.includes('Reference '));
  }
  globalThis.fetch = async () => Response.json(activated);
  assert.equal((await api.activateFeeConfig(zero)).status, 'Active');
});

test('rounding reads the initial decision and conditionally writes only enabled and the reviewed version', async () => {
  const initial = { enabled: true, version: 1, changedAt: '2026-12-01T00:00:00Z', changedBy: null };
  const saved = { enabled: false, version: 2, changedAt: '2026-12-03T00:00:00Z', changedBy: id };
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return Response.json(init.method === 'GET' ? initial : saved);
  };
  assert.deepEqual(await api.roundingSetting(), initial);
  assert.deepEqual(await api.roundingSetting({ enabled: false, expectedVersion: 1 }), saved);
  assert.equal(calls[0].init.cache, 'no-store');
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[1].init.method, 'PATCH');
  assert.deepEqual(JSON.parse(calls[1].init.body), { enabled: false, expectedVersion: 1 });
  assert.ok(calls.every(call => call.url === '/api/v1/admin/fees/rounding' && !call.init.headers['X-Admin-User-Id']));
});

test('rounding accepts fractional seconds while requiring an integer version on the wire', async () => {
  const initial = { enabled: true, version: 1, changedAt: '2026-12-28T17:35:55.605985Z', changedBy: null };
  globalThis.fetch = async () => Response.json(initial);
  assert.deepEqual(await api.readRoundingSetting(), initial);
  for (const version of ['1.0', '1e0', '1.00000000000000001']) {
    const raw = JSON.stringify(initial).replace('"version":1', '"version":' + version);
    globalThis.fetch = async () => new Response(raw, { headers: { 'Content-Type': 'application/json' } });
    await assert.rejects(api.readRoundingSetting(), /Refresh the rounding setting/);
  }
});

test('stale rounding edits are not retried and unproven settings never become a default', async () => {
  let writes = 0;
  const change = { enabled: false, expectedVersion: 1 };
  globalThis.fetch = async () => { writes++; return Response.json({ code: 'CONFLICT', message: 'private' }, { status: 409 }); };
  await assert.rejects(api.roundingSetting(change), error => error.status === 409 && !api.uncertainFeeWrite(error)
    && !error.message.includes('private'));
  assert.equal(writes, 1);
  const valid = { enabled: false, version: 2, changedBy: id, changedAt: '2026-12-01T00:00:00Z' };
  for (const patch of [{ version: 0 }, { version: '2' }, { changedBy: null }, { changedBy: 'user' },
    { changedAt: 'invalid' }, { enabled: 0 }]) {
    globalThis.fetch = async () => Response.json({ ...valid, ...patch });
    await assert.rejects(api.roundingSetting(), /Refresh the rounding setting.*Reference/);
  }
  for (const patch of [{ version: 3 }, { enabled: true }]) {
    globalThis.fetch = async () => Response.json({ ...valid, ...patch });
    await assert.rejects(api.roundingSetting(change), api.uncertainFeeWrite);
  }
  globalThis.fetch = async () => new Response(JSON.stringify(valid).replace('"version":2', '"version":2.0000000000000000001'));
  await assert.rejects(api.roundingSetting(), /Reference/);
});

test('settings reads use the session only and retain server paging, filters and repeated sort keys', async () => {
  const calls = [];
  const setting = { enabled: false, version: 4, changedAt: '2026-12-01T00:00:00Z', changedBy: id };
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return url.endsWith('/rounding') ? Response.json(setting)
      : pageResponse('', '{"number":0,"size":10,"totalElements":0,"totalPages":0}');
  };
  const filters = { feeType: 'Deposit', currency: 'CAD', status: 'Active', calculationMethod: 'Flat', size: 10 };
  assert.deepEqual((await api.listFeeConfigs(filters)).content, []);
  await api.listFeeConfigs({ size: 10 });
  assert.deepEqual(await api.readRoundingSetting(), setting);
  assert.equal(calls[0].url, '/api/v1/admin/fees/configs?page=0&size=10&sort=createdAt%2Cdesc&sort=id%2Casc'
    + '&feeType=DEPOSIT_FEE&currency=CAD&status=ACTIVE&calculationMethod=FLAT');
  assert.match(calls[1].url, /&includeDeposits=true$/);
  assert.equal(calls[2].url, '/api/v1/admin/fees/rounding');
  for (const { init } of calls) {
    assert.equal(init.method, 'GET');
    assert.equal(init.mode, 'same-origin');
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.cache, 'no-store');
    assert.equal(init.redirect, 'error');
    assert.equal(init.referrerPolicy, 'no-referrer');
    assert.deepEqual(Object.keys(init.headers).sort(), ['Accept', 'X-Correlation-ID']);
  }
});

test('both settings reads reject late results after the session or filters change', async () => {
  for (const read of [signal => api.listFeeConfigs({}, signal), api.readRoundingSetting]) {
    const controller = new AbortController();
    let complete;
    globalThis.fetch = (url, init) => new Promise(resolve => {
      complete = () => {
        assert.ok(init.signal.aborted);
        resolve(url.endsWith('/rounding')
          ? Response.json({ enabled: false, version: 2, changedAt: '2026-12-01T00:00:00Z', changedBy: id })
          : pageResponse(configuration));
      };
    });
    const pending = read(controller.signal);
    controller.abort();
    complete();
    await assert.rejects(pending, { name: 'AbortError' });
  }
});

test('settings reject an incomplete page instead of showing the empty or partial result', async () => {
  globalThis.fetch = async () => pageResponse(configuration, '{"number":0,"size":20,"totalElements":2,"totalPages":1}');
  await assert.rejects(api.listFeeConfigs({}), api.FeeApiError);
});
