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
