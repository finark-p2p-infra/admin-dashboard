import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/features/exchanges/api/adminExchangesApi.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const api = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const id = '00000000-0000-4000-8000-000000000001';
const user = '00000000-0000-4000-8000-000000000002';
const row = `{"batchId":"${id}","userId":"${user}","quoteId":null,"createdAt":"2026-11-27T12:00:00Z","status":"PENDING","sourceCurrency":"NGN","targetCurrency":"CAD","requestedAmount":12345678901234.1234,"allocatedAmount":0,"remainingAmount":12345678901234.1234,"requestedSourceAmount":null,"quotedSourceAmount":null,"unallocatedSourceAmount":null,"quotedTargetAmount":null}`;

test('search forwards filters and retains exact amounts and pagination', async () => {
  let path;
  globalThis.fetch = async (url) => { path = url; return new Response(`{"content":[${row}],"page":1,"size":10,"totalElements":11,"totalPages":2}`); };
  const page = await api.searchAdminExchanges({ userId: user, status: 'PENDING', page: 1, size: 10 });
  const url = new URL(path, 'http://localhost');
  assert.equal(url.pathname, '/internal/admin/exchanges');
  assert.equal(url.searchParams.get('userId'), user);
  assert.equal(url.searchParams.get('status'), 'PENDING');
  assert.equal(page.content[0].requestedAmount, '12345678901234.1234');
  assert.equal(page.totalElements, 11);
});

test('resume failure reports unknown outcome for timeouts, rate limits and server errors', async () => {
  for (const status of [408, 429, 500, 503]) {
    globalThis.fetch = async () => new Response('{"message":"Unavailable"}', { status });
    await assert.rejects(api.resumeAdminExchange(id), /outcome may be unknown.*refresh/i);
  }
  globalThis.fetch = async () => new Response('{"message":"Only pending exchanges may be resumed"}', { status: 409 });
  await assert.rejects(api.resumeAdminExchange(id), /Only pending exchanges/);
});

test('detail rejects a different exchange and malformed settlement values', async () => {
  const detail = row.replace(/}$/, ',"legs":[]}');
  globalThis.fetch = async () => new Response(detail);
  await assert.rejects(api.getAdminExchange(user), /invalid exchange details/);
  globalThis.fetch = async () => new Response(detail.replace('"remainingAmount":12345678901234.1234', '"remainingAmount":"unknown"'));
  await assert.rejects(api.getAdminExchange(id), /invalid exchange details/);
});
