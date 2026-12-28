import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { feeCurrencies } from '../feeCatalogue.mjs';
import { assertSameCommand, loadApi } from './load-api.mjs';

const api = await loadApi('fees/api/feesApi');
const recovery = await loadApi('fees/feeRecovery');
const fetchOriginal = globalThis.fetch;
afterEach(() => { globalThis.fetch = fetchOriginal; });
const actor = '10000000-0000-4000-8000-000000000001';
const id = '20000000-0000-4000-8000-000000000001';
const prior = '20000000-0000-4000-8000-000000000002';
const key = '30000000-0000-4000-8000-000000000001';
const input = { type: 'Deposit', currency: 'CAD', method: 'Percentage', status: 'Draft', value: '1.234567',
  minFee: '0.25', maxFee: '10.00', effectiveFrom: '2099-01-01T11:00:00.123456Z' };
const draft = { ...input, id, version: 8 };
const response = { id, version: 8, feeType: 'DEPOSIT_FEE', calculationMethod: 'PERCENTAGE', status: 'DRAFT',
  currency: 'CAD', value: '1.234567', minFee: '0.25', maxFee: '10.00', effectiveFrom: input.effectiveFrom,
  effectiveTo: null, deductionSide: 'SOURCE', deductionSource: null };
const next = { enabled: false, expectedVersion: 2 };
const saved = { enabled: false, version: 3, changedAt: '2030-01-01T00:00:00.123456Z', changedBy: actor };

/** Use an isolated single grant even when a display role suggests more authority. */
function session(permission) {
  return { account: { id: actor }, permissions: [permission], roles: ['SUPER_ADMIN'], csrf: 'synthetic-proof' };
}

/** Require a single authenticated JSON attempt. No actor, browser bearer or URL parameters allowed. */
function checkRequest({ url, init }, method, path, keyed = false) {
  assert.equal(url, '/api/v1/admin/fees/' + path);
  assert.equal(init.method, method);
  assert.equal(init.mode, 'same-origin');
  assert.equal(init.credentials, 'same-origin');
  assert.equal(init.redirect, 'error');
  assert.equal(init.cache, 'no-store');
  assert.equal(init.headers['X-CSRF-TOKEN'], 'synthetic-proof');
  assert.equal(init.headers['Content-Type'], 'application/json');
  assert.deepEqual(Object.keys(init.headers).sort(), ['Accept', 'Content-Type', 'X-CSRF-TOKEN', 'X-Correlation-ID',
    ...(keyed ? ['Idempotency-Key'] : [])].sort());
  return JSON.parse(init.body);
}

/** Build a complete service page for review or recovery. */
function page(content, number = 0, size = 20, totalElements = content.length) {
  return Response.json({ content, page: { size, number, totalElements, totalPages: Math.ceil(totalElements / size) } });
}

test('the build uses only ordered active currencies with valid unique minor units', () => {
  const cad = { code: 'CAD', isActive: true, minorUnits: 2 };
  const jpy = { code: 'JPY', isActive: true, minorUnits: 0 };
  assert.deepEqual(feeCurrencies({ supportedCurrencies: [jpy, { ...cad, isActive: false }, cad] }),
    { currencies: ['JPY', 'CAD'], minorUnits: { JPY: 0, CAD: 2 } });
  for (const list of [[], [cad, cad], [{ ...cad, code: 'cad' }], [{ ...cad, minorUnits: 5 }],
    [{ ...cad, minorUnits: '2' }], [{ ...cad, isActive: undefined }]]) {
    assert.throws(() => feeCurrencies({ supportedCurrencies: list }));
  }
});

test('the wrong grant, an empty proof or an invalid creation key cannot send a command', async () => {
  let calls = 0;
  globalThis.fetch = async () => { calls++; return new Response(); };
  const wrong = session('fee.config.create.all');
  for (const context of [wrong, { ...session(api.feeCreatePermission), csrf: '' }]) {
    await assert.rejects(api.createFeeConfig(input, 2, context, key), { status: 403 });
  }
  await assert.rejects(api.previewFeeConfig(input, '100', 2, wrong), { status: 403 });
  await assert.rejects(api.activateFeeConfig(draft, wrong, prior), { status: 403 });
  await assert.rejects(api.roundingSetting(next, wrong), { status: 403 });
  await assert.rejects(api.createFeeConfig(input, 2, session(api.feeCreatePermission), 'broken'), { status: 400 });
  await assert.rejects(api.createFeeConfig({ ...input, status: 'Active' }, 2, session(api.feeCreatePermission), key), { status: 400 });
  assert.equal(calls, 0);
});

test('preview preserves decimal tokens and never attaches a creation key', async () => {
  globalThis.fetch = async (url, init) => {
    const preview = checkRequest({ url, init }, 'POST', 'configs/preview');
    assert.equal(preview.config.value, '1.234567');
    assert.ok(init.body.includes('"grossAmount":9007199254740.12'));
    return new Response('{"currency":"CAD","grossAmount":9007199254740.12,"feeAmount":10.00,"netAmount":9007199254730.12,"activationSupported":true}');
  };
  const result = await api.previewFeeConfig(input, '9007199254740.12', 2, session(api.feePreviewPermission));
  assert.equal(result.netAmount, '9007199254730.12');
});

test('creation retains exactly the original terms and key after a lost reply and requires explicit recovery', async () => {
  const context = session(api.feeCreatePermission);
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    if (calls.length === 1) throw new Error('offline');
    return Response.json(response, { status: 201 });
  };
  await assert.rejects(api.createFeeConfig(input, 2, context, key), api.uncertainFeeWrite);
  assert.equal(calls.length, 1);
  const attempt = recovery.restoreDraft(JSON.stringify({ terms: input, key }));
  assert.equal((await api.createFeeConfig(attempt.terms, 2, context, attempt.key, true)).id, id);
  assertSameCommand(calls[0], calls[1]);
  assert.equal(checkRequest(calls[0], 'POST', 'configs', true).status, 'DRAFT');
  assert.equal(calls[0].init.headers['Idempotency-Key'], key);
  const past = { ...input, effectiveFrom: '2001-01-01T00:00:00Z' };
  await assert.rejects(api.createFeeConfig(past, 2, context, key), { status: 400 });
  globalThis.fetch = async () => Response.json({ ...response, effectiveFrom: past.effectiveFrom }, { status: 201 });
  assert.equal((await api.createFeeConfig(past, 2, context, key, true)).id, id);
  globalThis.fetch = async () => Response.json({ ...response, effectiveFrom: '2099-01-01T11:00:00.123457Z' }, { status: 201 });
  await assert.rejects(api.createFeeConfig(input, 2, context, key), api.uncertainFeeWrite);
});

test('recovery markers isolate accounts and operations, preserve prior attempts and reject damaged records', () => {
  const context = session(api.feeCreatePermission);
  const name = recovery.markerKey(context, 'create');
  assert.notEqual(name, recovery.markerKey({ account: { id: prior } }, 'create'));
  assert.notEqual(name, recovery.markerKey(context, 'activate'));
  assert.equal(recovery.restoreDraft('invalid'), undefined);
  assert.equal(recovery.restoreTarget('{"id":"wrong"}'), undefined);
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  const store = new Map();
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    setItem: (k, v) => store.set(k, v), getItem: k => store.get(k) ?? null, removeItem: k => store.delete(k),
  } });
  try {
    const raw = JSON.stringify({ key, terms: input });
    recovery.remember(name, raw);
    assert.throws(() => recovery.remember(name, 'different'));
    recovery.retire(name, 'different');
    assert.equal(recovery.readMarker(name), raw);
    recovery.retire(name, raw);
    assert.equal(recovery.readMarker(name), null);
  } finally {
    if (storage) Object.defineProperty(globalThis, 'sessionStorage', storage);
    else delete globalThis.sessionStorage;
  }
});

test('activation reviews a complete matching active set and rejects ambiguity or an incomplete list', async () => {
  const active = { ...response, id: prior, status: 'ACTIVE', version: 7 };
  globalThis.fetch = async url => {
    const params = new URL(url, 'https://fixture.invalid').searchParams;
    assert.equal(params.get('feeType'), 'DEPOSIT_FEE');
    assert.equal(params.get('currency'), 'CAD');
    assert.equal(params.get('status'), 'ACTIVE');
    return page([active]);
  };
  assert.equal((await api.activePredecessor(draft)).id, prior);
  globalThis.fetch = async () => page([]);
  assert.equal(await api.activePredecessor(draft), null);
  for (const make of [() => page([active, active]), () => page([], 0, 20, 1),
    () => page([{ ...active, currency: 'NGN' }]), () => page([{ ...active, id }])]) {
    globalThis.fetch = async () => make();
    await assert.rejects(api.activePredecessor(draft));
  }
});

test('only drafts can be approved and the PATCH carries the reviewed ID or explicit null', async () => {
  const context = session(api.feeActivatePermission);
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, init });
    return Response.json({ ...response, status: 'ACTIVE' });
  };
  for (const invalid of [undefined, id, 'wrong']) {
    await assert.rejects(api.activateFeeConfig(draft, context, invalid), { status: 400 });
  }
  await assert.rejects(api.activateFeeConfig({ ...draft, status: 'Inactive' }, context, prior), { status: 400 });
  assert.equal(calls.length, 0);
  for (const reviewed of [null, prior]) {
    await api.activateFeeConfig(draft, context, reviewed);
    assert.deepEqual(checkRequest(calls.at(-1), 'PATCH', 'configs/' + id + '/activate'), { expectedActiveConfigId: reviewed });
  }
  assert.equal(calls.length, 2);
});

test('unknown activation finds the target beyond page one without another PATCH', async () => {
  let reads = 0;
  globalThis.fetch = async (url, init) => {
    assert.equal(init.method, 'GET');
    return reads++ === 0 ? page(Array(50).fill({ ...response, id: prior }), 0, 50, 51)
      : page([{ ...response, status: 'INACTIVE' }], 1, 50, 51);
  };
  assert.equal((await api.findConfiguration(draft)).status, 'Inactive');
  assert.equal(reads, 2);
});

test('rounding submits only the reviewed change and verifies actor and successor before reporting success', async () => {
  const context = session(api.feeUpdatePermission);
  globalThis.fetch = async (url, init) => {
    assert.deepEqual(checkRequest({ url, init }, 'PATCH', 'rounding'), next);
    return Response.json(saved);
  };
  assert.deepEqual(await api.roundingSetting(next, context), saved);
  for (const invalid of [{ ...saved, changedBy: prior }, { ...saved, version: 4 }]) {
    globalThis.fetch = async () => Response.json(invalid);
    await assert.rejects(api.roundingSetting(next, context), api.uncertainFeeWrite);
  }
});
