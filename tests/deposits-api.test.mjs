import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

/** Compile the API client with its shared lossless JSON parser for Node. */
const compile = source => ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022}}).outputText;
const fee = await readFile(new URL('../src/features/fees/api/feesApi.ts', import.meta.url), 'utf8');
const moduleUrl = `data:text/javascript;base64,${Buffer.from(compile(fee)).toString('base64')}`;
const source = (await readFile(new URL('../src/features/deposits/api/depositsApi.ts', import.meta.url), 'utf8')).replace('../../fees/api/feesApi', moduleUrl);
const api = await import(`data:text/javascript;base64,${Buffer.from(compile(source)).toString('base64')}`);
const depositModuleUrl = `data:text/javascript;base64,${Buffer.from(compile(source)).toString('base64')}`;
const createSource = (await readFile(new URL('../src/features/deposits/api/createDepositApi.ts', import.meta.url), 'utf8')).replace('../../fees/api/feesApi', moduleUrl).replace('./depositsApi', depositModuleUrl);
const createApi = await import(`data:text/javascript;base64,${Buffer.from(compile(createSource)).toString('base64')}`);
const original = globalThis.fetch;
afterEach(() => {globalThis.fetch = original;});
const id = '00000000-0000-4000-8000-000000000001';
const deposit = `{"depositId":"${id}","userId":"${id}","depositReference":"D1","externalBankReference":null,"proofFileUrl":null,"currency":"CAD","amount":12345678901234.1234,"status":"PENDING","createdAt":"2026-01-01T00:00:00Z"}`;

test('deposit creation preserves the selected user, exact amount and retry key', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({url, init}); if (calls.length === 1) throw new Error('lost response'); return new Response(`{"depositId":"${id}","depositReference":"D1","status":"PENDING"}`, {status:201}); };
  const attempt = {userId:id, userLabel:'Test User', key:'same-key', currency:'CAD', amount:'12345678901234.1234'};
  await assert.rejects(createApi.createDeposit(attempt));
  assert.equal((await createApi.createDeposit(attempt)).depositId, id);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[0].init.headers['X-User-ID'], id);
  assert.equal(JSON.parse(calls[0].init.body).amount, attempt.amount);
});

test('deposit search and detail preserve amounts and validate identity', async () => {
  globalThis.fetch = async url => new Response(url.includes('?') ? `{"content":[${deposit}],"page":0,"size":20,"totalElements":1}` : deposit);
  assert.equal((await api.listDeposits('PENDING', 0)).content[0].amount, '12345678901234.1234');
  assert.equal((await api.getDeposit(id)).depositId, id);
  await assert.rejects(api.getDeposit('bad'), /valid deposit ID/);
});
test('approval retry uses identical action identity and payload', async () => {
  const calls = [];
  globalThis.fetch = async (url, init) => {calls.push({url, init}); if (calls.length === 1) throw new Error('lost'); return new Response(`{"depositId":"${id}","status":"CREDIT_PENDING"}`);};
  const attempt = {depositId:id, action:'approve', key:'same-key', body:{confirmedAmount:'100.0000', adminNote:'checked'}};
  await assert.rejects(api.actOnDeposit(attempt)); assert.equal(await api.actOnDeposit(attempt), 'CREDIT_PENDING');
  assert.deepEqual(calls[0], calls[1]); assert.equal(calls[0].init.headers['Idempotency-Key'], 'same-key');
});
test('manual checks use only the admin evidence route without submitting another approval or payment', async () => {
  const calls = [];
  const statuses = ['CREDIT_PENDING', 'COMPLETED', 'FAILED_REQUIRES_REVIEW'];
  globalThis.fetch = async (url, init) => {
    calls.push({url, init});
    if (calls.length === 1) throw new Error('lost reply');
    return Response.json({depositId: id, status: statuses[calls.length - 2]});
  };
  const check = {depositId: id, action: 'check-credit'};
  await assert.rejects(api.actOnDeposit(check), /lost reply/);
  assert.equal(calls.length, 1);
  for (const status of statuses) assert.equal(await api.actOnDeposit(check), status);
  for (const call of calls) assert.deepEqual(call, {
    url: `/api/v1/admin/deposits/${id}/wallet-credit/retry`, init: {method: 'POST'},
  });
});
test('foreign or unexpected status responses cannot confirm the selected credit', async () => {
  for (const value of [{depositId: 'other', status: 'COMPLETED'}, {depositId: id, status: 'REJECTED'},
    {depositId: id, status: 'UNKNOWN'}, {depositId: id}]) {
    globalThis.fetch = async () => Response.json(value);
    await assert.rejects(api.actOnDeposit({depositId: id, action: 'check-credit'}), /invalid action result/);
  }
});
test('ambiguous failures preserve recovery even after a later rejection', () => {
  const mismatch = new api.DepositApiError('Confirmed amount does not match deposit amount', 409);
  assert.equal(api.isDefinitiveFirstRejection(mismatch, false), true);
  assert.equal(api.isDefinitiveFirstRejection(mismatch, true), false);
  assert.equal(api.isDefinitiveFirstRejection(new api.DepositApiError('conflict', 409), false), false);
  for (const code of [408, 429, 500]) assert.equal(api.isDefinitiveFirstRejection(new api.DepositApiError('failure', code), false), false);
  assert.equal(api.isDefinitiveFirstRejection(new api.DepositApiError('bad request', 400), false), true);
});

const recoveryId = '00000000-0000-4000-8000-000000000003';
const customer = '00000000-0000-4000-8000-000000000002';
const pending = { ...JSON.parse(deposit), userId: customer, amount: '12345678901234.1234',
  status: 'CREDIT_PENDING', recovery: { action: 'RECOVER', reference: null, version: '601' } };
const completed = { depositId: id, status: 'COMPLETED', outcome: 'COMPLETED', correlationId: id,
  ledgerEntryId: id, recoveryId };

test('explicit recovery and resume send only the original terms, confirmation and durable reference', async () => {
  const requests = [];
  globalThis.fetch = async (url, init) => {
    requests.push({ url, init });
    if (requests.length === 1) throw new Error('sensitive upstream details');
    return Response.json(completed);
  };
  await assert.rejects(api.recoverDeposit(pending, '  Verified  ', true), /Reference [0-9a-f-]{36}/);
  assert.equal(requests.length, 1);
  const resumed = { ...pending, recovery: { action: 'RESUME', reference: recoveryId, version: '603' } };
  assert.equal((await api.recoverDeposit(resumed, 'Verified', true)).outcome, 'COMPLETED');
  assert.equal(requests.length, 2);
  for (const [index, {url, init}] of requests.entries()) {
    assert.equal(url, '/api/v1/admin/deposits/' + id + '/wallet-credit/recover');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers['Idempotency-Key'], undefined);
    assert.match(init.headers['X-Correlation-ID'], /^[0-9a-f-]{36}$/);
    assert.deepEqual(JSON.parse(init.body), { userId: customer, currency: 'CAD', confirmedAmount: pending.amount,
      version: index ? '603' : '601', recoveryId: index ? recoveryId : null, reason: 'Verified',
      confirmation: 'PAYMENT_RECEIVED_AND_NOT_REVERSED' });
  }
});

test('recovery requires server eligibility, valid identity and reason plus an explicit confirmation', async () => {
  let writes = 0;
  globalThis.fetch = async () => { writes++; return Response.json(completed); };
  for (const reason of ['', '   ', 'a\nb', 'X'.repeat(251)]) await assert.rejects(api.recoverDeposit(pending, reason, true));
  await assert.rejects(api.recoverDeposit(pending, 'verified', false));
  for (const override of [{ status: 'REJECTED' }, { status: 'COMPLETED' }, { recovery: null },
    { recovery: { ...pending.recovery, version: 'x' } }, ...['NONE', 'WAIT', 'RESUME', 'OTHER'].map(action =>
      ({ recovery: { ...pending.recovery, action } }))]) {
    await assert.rejects(api.recoverDeposit({ ...pending, ...override }, 'verified', true));
  }
  assert.equal(writes, 0);
  const refused = { ...pending, status: 'FAILED_REQUIRES_REVIEW' };
  assert.equal((await api.recoverDeposit(refused, 'wallet corrected', true)).outcome, 'COMPLETED');
});

test('inconsistent outcomes never confirm a credit and failures retain a safe trace reference', async () => {
  const send = () => api.recoverDeposit({ ...pending, recovery: { ...pending.recovery, reference: recoveryId } }, 'verified', true);
  for (const changes of [{ depositId: customer }, { recoveryId: customer }, { ledgerEntryId: null },
    { status: 'CREDIT_PENDING' }, { correlationId: 'unsafe data' }]) {
    globalThis.fetch = async () => Response.json({ ...completed, ...changes });
    await assert.rejects(send(), /unconfirmed.*Reference/);
  }
  for (const [outcome, status] of [['RECOVERY_PENDING', 'CREDIT_PENDING'], ['CONFLICT', 'CREDIT_PENDING'],
    ['REQUIRES_REVIEW', 'FAILED_REQUIRES_REVIEW']]) {
    globalThis.fetch = async () => Response.json({ ...completed, status, outcome, ledgerEntryId: null });
    assert.equal((await send()).outcome, outcome);
  }
  for (const status of [400, 403, 409, 503]) {
    globalThis.fetch = async () => new Response('private upstream details', { status, headers: { 'X-Correlation-ID': id } });
    await assert.rejects(send(), error => error.message.endsWith('Reference ' + id) && !error.message.includes('private'));
  }
});

test('receipt checks cover late original credits after a declined recovery only with service evidence', () => {
  const declined = { ...pending, status: 'FAILED_REQUIRES_REVIEW' };
  assert.equal(api.canCheckCredit(pending), true);
  assert.equal(api.canCheckCredit(declined), false);
  assert.equal(api.canCheckCredit({ ...declined, recovery: null }), false);
  const recovery = { ...pending.recovery, reference: recoveryId };
  assert.equal(api.canCheckCredit({ ...declined, recovery }), true);
  assert.equal(api.canCheckCredit({ ...declined, recovery: { ...recovery, action: 'NONE' } }), false);
  assert.equal(api.canCheckCredit({ ...declined, recovery, status: 'COMPLETED' }), false);
});
