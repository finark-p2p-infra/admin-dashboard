import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

/** Transpile the TypeScript client and its parser for execution in Node tests. */
const compile = (source) => ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const feeSource = await readFile(new URL('../src/features/fees/api/feesApi.ts', import.meta.url), 'utf8');
const feeModule = `data:text/javascript;base64,${Buffer.from(compile(feeSource)).toString('base64')}`;
const source = (await readFile(new URL('../src/features/transactions/api/transactionsApi.ts', import.meta.url), 'utf8')).replace('../../fees/api/feesApi', feeModule);
const api = await import(`data:text/javascript;base64,${Buffer.from(compile(source)).toString('base64')}`);
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const id = '00000000-0000-4000-8000-000000000001';
const transaction = `{"transactionId":"${id}","transactionRef":"TX-1","matchId":"${id}","status":"COMPLETED","creatorDebitAmount":12345678901234.1234,"matcherDebitAmount":100.0000,"exchangeRate":1000.00000000,"feeAmount":null,"feeCurrency":null,"feeConfigVersion":null,"createdAt":"2026-11-01T00:00:00Z","completedAt":null}`;

test('admin transaction search forwards filters and preserves decimal amounts', async () => {
  let path;
  globalThis.fetch = async (url) => { path = url; return new Response(`{"content":[${transaction}],"page":0,"size":20,"totalElements":1,"totalPages":1,"first":true,"last":true}`); };
  const page = await api.searchTransactions({ page: 0, userId: id, status: 'COMPLETED', fromDate: '2026-11-01T00:00:00.000Z' });
  const params = new URL(path, 'http://localhost').searchParams;
  assert.equal(params.get('userId'), id); assert.equal(params.get('status'), 'COMPLETED'); assert.equal(params.get('page'), '0');
  assert.equal(page.content[0].creatorDebitAmount, '12345678901234.1234'); assert.equal(page.totalElements, 1);
});

test('history is scoped to requested transaction and rejects malformed responses', async () => {
  globalThis.fetch = async () => new Response(`[{"historyId":"${id}","transactionId":"${id}","previousStatus":null,"newStatus":"INITIATED","reason":null,"createdAt":"2026-11-01T00:00:00Z"}]`);
  assert.equal((await api.transactionHistory(id))[0].newStatus, 'INITIATED');
  await assert.rejects(api.transactionHistory('invalid'), /Invalid transaction ID/);
  globalThis.fetch = async () => new Response('{"content":[],"page":0}');
  await assert.rejects(api.searchTransactions({ page: 0 }), /invalid transaction page/);
});
