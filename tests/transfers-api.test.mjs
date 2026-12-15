import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadApi } from './load-api.mjs';

const api = await loadApi('transfers/api/transfersApi');
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const id = '00000000-0000-4000-8000-000000000001';
const item = `{"transferId":"${id}","userId":"${id}","walletId":"${id}","transferReference":"TR-1","status":"FAILED","amount":12345678901234.1234,"fee":1.0000,"totalDebitAmount":12345678901235.1234,"currency":"CAD","payoutMethod":"INTERAC","providerReference":null,"failureCode":"FAILED","failureReason":"Not paid","walletDebitReference":"debit","walletRefundReference":null,"refunded":false,"createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-11-01T00:00:00Z","transferType":"WITHDRAWAL","payoutMode":"SIMULATED","retryEligible":false,"retryUnavailableReason":"Refund pending","refundEligible":true,"refundUnavailableReason":null,"refundPending":true}`;

test('transfer list forwards filters and preserves amount and service eligibility', async () => {
  let path;
  globalThis.fetch = async (url) => { path = url; return new Response(`{"content":[${item}],"number":0,"totalElements":1,"totalPages":1,"first":true,"last":true}`); };
  const page = await api.searchTransfers({ page: 0, userId: id, status: 'FAILED', transferReference: 'TR-1' });
  const query = new URL(path, 'http://localhost').searchParams;
  assert.equal(query.get('userId'), id); assert.equal(query.get('transferReference'), 'TR-1');
  assert.equal(query.get('status'), 'FAILED');
  assert.equal(page.content[0].status, 'FAILED');
  assert.equal(page.content[0].amount, '12345678901234.1234');
  assert.equal(page.content[0].retryEligible, false); assert.equal(page.content[0].refundPending, true);
});

test('transfer filters and responses accept only current service statuses', async () => {
  assert.deepEqual(api.transferStatuses, ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED']);
  for (const status of api.transferStatuses) {
    globalThis.fetch = async () => new Response(item.replace('"status":"FAILED"', `"status":"${status}"`));
    assert.equal((await api.getTransfer(id)).status, status);
  }
  const retired = item.replace('"status":"FAILED"', '"status":"CANCELLED"');
  globalThis.fetch = async () => new Response(retired);
  await assert.rejects(api.searchTransfers({ page: 0, status: 'CANCELLED' }), /Invalid transfer status/);
  await assert.rejects(api.getTransfer(id), /invalid transfer details/);
  globalThis.fetch = async () => new Response(`{"content":[${retired}],"number":0,"totalElements":1,"totalPages":1,"first":true,"last":true}`);
  await assert.rejects(api.searchTransfers({ page: 0 }), /invalid page/);
});

test('detail validates identity and does not invent action eligibility', async () => {
  globalThis.fetch = async () => new Response(item);
  assert.equal((await api.getTransfer(id)).payoutMode, 'SIMULATED');
  globalThis.fetch = async () => new Response(item.replace('"retryEligible":false', '"retryEligible":null'));
  await assert.rejects(api.getTransfer(id), /invalid transfer details/);
});

test('writes require a reason, never retry automatically, and report uncertain responses', async () => {
  let calls = 0, sent;
  globalThis.fetch = async (url, init) => { calls++; sent = { url, init }; return new Response('{"message":"timeout"}', { status: 503 }); };
  await assert.rejects(api.actOnTransfer(id, 'retry', '   '), /reason/);
  await assert.rejects(api.actOnTransfer(id, 'retry', 'Investigation complete'), /outcome may be unknown/);
  assert.equal(calls, 1); assert.equal(sent.url, `/api/v1/admin/transfers/${id}/retry`);
  assert.deepEqual(JSON.parse(sent.init.body), { reason: 'Investigation complete' });
  globalThis.fetch = async () => new Response(null, { status: 204 });
  await api.actOnTransfer(id, 'refund', 'Refund approved');
});

test('ProblemDetail uses approved transfer guidance and hides arbitrary diagnostics', async () => {
  const denial = 'Latest payout failure is not retryable.';
  for (const [detail, expected] of [[denial, true], ['provider-response-private', false]]) {
    let sent = 0;
    globalThis.fetch = async () => {
      sent++;
      return Response.json({ type: 'about:blank', title: 'Conflict', detail, status: 409 },
        { status: 409, headers: { 'Content-Type': 'application/problem+json', 'X-Correlation-ID': 'transfer-trace' } });
    };
    await assert.rejects(api.actOnTransfer(id, 'retry', 'reviewed'), error => {
      assert.equal(error.message.includes(denial), expected);
      assert.match(error.message, /Reference transfer-trace$/);
      assert.doesNotMatch(error.message, /provider-response-private/);
      return true;
    });
    assert.equal(sent, 1);
  }
});

test('wrong action receipts and route failures require manual reconciliation', async () => {
  for (const [action, reply] of [
    ['retry', new Response(null, { status: 204 })],
    ['retry', Response.json({ transferId: 'another', status: 'COMPLETED' })],
    ['refund', Response.json({}, { status: 202 })],
    ['refund', Response.json({ status: 404 }, { status: 404 })],
  ]) {
    let calls = 0;
    globalThis.fetch = async () => { calls++; return reply; };
    await assert.rejects(api.actOnTransfer(id, action, 'checked'), /Refresh the transfer.*Reference /);
    assert.equal(calls, 1);
  }
});
