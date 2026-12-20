import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadApi } from './load-api.mjs';

const api = await loadApi('transfers/api/transfersApi');
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });
const id = '00000000-0000-4000-8000-000000000001';
const item = `{"transferId":"${id}","userId":"${id}","walletId":"${id}","transferReference":"TR-1","status":"FAILED","amount":12345678901234.1234,"fee":1.0000,"totalDebitAmount":12345678901235.1234,"currency":"CAD","payoutMethod":"INTERAC","providerReference":null,"failureCode":"FAILED","failureReason":"Not paid","walletDebitReference":"debit","walletRefundReference":null,"refunded":false,"createdAt":"2026-11-01T00:00:00Z","updatedAt":"2026-11-01T00:00:00Z","transferType":"SELF_WITHDRAWAL","payoutMode":"SIMULATED","refundEligible":true,"refundUnavailableReason":null,"refundPending":true}`;

test('transfer list forwards filters and preserves amount and service eligibility', async () => {
  let path;
  globalThis.fetch = async (url) => { path = url; return new Response(`{"content":[${item}],"number":0,"totalElements":1,"totalPages":1,"first":true,"last":true}`); };
  const page = await api.searchTransfers({ page: 0, userId: id, status: 'FAILED', transferReference: 'TR-1' });
  const query = new URL(path, 'http://localhost').searchParams;
  assert.equal(query.get('userId'), id); assert.equal(query.get('transferReference'), 'TR-1');
  assert.equal(query.get('status'), 'FAILED');
  assert.equal(page.content[0].status, 'FAILED');
  assert.equal(page.content[0].amount, '12345678901234.1234');
  assert.equal(page.content[0].refundEligible, true);
  assert.equal(page.content[0].refundPending, true);
});

test('transfer filters and responses accept only current service statuses', async () => {
  assert.deepEqual(api.transferStatuses, ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED']);
  for (const status of api.transferStatuses) {
    globalThis.fetch = async () => new Response(item.replace('"status":"FAILED"', `"status":"${status}"`)
      .replace('"refundEligible":true', '"refundEligible":false').replace('"refundPending":true', '"refundPending":false'));
    assert.equal((await api.getTransfer(id)).status, status);
  }
  const retired = item.replace('"status":"FAILED"', '"status":"CANCELLED"');
  globalThis.fetch = async () => new Response(retired);
  await assert.rejects(api.searchTransfers({ page: 0, status: 'CANCELLED' }), /Invalid transfer status/);
  await assert.rejects(api.getTransfer(id), /invalid transfer details/);
  globalThis.fetch = async () => new Response(`{"content":[${retired}],"number":0,"totalElements":1,"totalPages":1,"first":true,"last":true}`);
  await assert.rejects(api.searchTransfers({ page: 0 }), /invalid page/);
});

test('detail validates identity and requires explicit refund eligibility', async () => {
  globalThis.fetch = async () => new Response(item);
  assert.equal((await api.getTransfer(id)).payoutMode, 'SIMULATED');
  globalThis.fetch = async () => new Response(item.replace('"refundEligible":true', '"refundEligible":null'));
  await assert.rejects(api.getTransfer(id), /invalid transfer details/);
});

test('a withdrawal retains the gross debit, fee and net instruction across payout and refund states', async () => {
  const pricing = { transferType: 'SELF_WITHDRAWAL', currency: 'CAD', payoutMethod: 'INTERAC',
    grossAmount: '100.00', feeAmount: '1.00', payoutAmount: '99.00' };
  const base = { ...JSON.parse(item), transferType: pricing.transferType, amount: '100.0000', fee: '1.0000',
    totalDebitAmount: '100.0000', pricing, refundPending: false, refundEligible: false, refundUnavailableReason: null };
  const refunded = { ...base, refunded: true, walletRefundReference: 'refund' };
  for (const row of [
    { ...base, status: 'PENDING', failureCode: null, failureReason: null },
    { ...base, status: 'COMPLETED', providerReference: 'paid', failureCode: null, failureReason: null },
    { ...base, refundPending: true, refundEligible: true }, refunded,
  ]) {
    globalThis.fetch = async () => Response.json(row);
    assert.deepEqual(await api.getTransfer(id), row);
  }
  for (const change of [{ pricing: undefined }, { pricing: { ...pricing, payoutAmount: '100' } },
    { refundPending: true }, { status: 'PENDING' }, { walletDebitReference: null }, { walletRefundReference: 'debit' }]) {
    globalThis.fetch = async () => Response.json({ ...refunded, ...change });
    await assert.rejects(api.getTransfer(id), /invalid transfer details.*Reference/);
  }
  const ordinary = { ...base, transferType: 'THIRD_PARTY_TRANSFER', fee: '0.0000',
    pricing: { ...pricing, transferType: 'THIRD_PARTY_TRANSFER', feeAmount: '0', payoutAmount: '100' } };
  globalThis.fetch = async () => Response.json(ordinary);
  assert.equal((await api.getTransfer(id)).pricing.feeAmount, '0');
  const paid = { ...ordinary, fee: '2', pricing: { ...ordinary.pricing, feeAmount: '2', payoutAmount: '98' } };
  for (const state of [{ refundPending: true }, { refunded: true, walletRefundReference: 'credited' }]) {
    globalThis.fetch = async () => Response.json({ ...paid, ...state });
    const result = await api.getTransfer(id);
    assert.equal(result.totalDebitAmount, '100.0000');
    assert.equal(result.pricing.payoutAmount, '98');
  }
  globalThis.fetch = async () => Response.json({ ...ordinary, pricing: { ...ordinary.pricing, feeAmount: null } });
  await assert.rejects(api.getTransfer(id), /invalid transfer details.*Reference/);
});

test('refunds require a reason and report an uncertain result after a single request', async () => {
  let calls = 0, sent;
  globalThis.fetch = async (url, init) => { calls++; sent = { url, init }; return new Response('{"message":"timeout"}', { status: 503 }); };
  await assert.rejects(api.refundTransfer(id, '   '), /reason/);
  await assert.rejects(api.refundTransfer(id, 'x'.repeat(501)), /reason/);
  await assert.rejects(api.refundTransfer(id, ' Investigation complete '), /outcome may be unknown/);
  assert.equal(calls, 1);
  assert.equal(sent.url, `/api/v1/admin/transfers/${id}/refund`);
  assert.equal(sent.init.method, 'POST');
  assert.deepEqual(JSON.parse(sent.init.body), { reason: 'Investigation complete' });
  globalThis.fetch = async () => new Response(null, { status: 204 });
  await api.refundTransfer(id, 'Resume pending refund');
});

test('ProblemDetail uses approved transfer guidance and hides arbitrary diagnostics', async () => {
  const denial = 'Latest payout outcome is unresolved; reconcile it before refunding.';
  for (const [detail, expected] of [[denial, true], ['provider-response-private', false]]) {
    let sent = 0;
    globalThis.fetch = async () => {
      sent++;
      return Response.json({ type: 'about:blank', title: 'Conflict', detail, status: 409 },
        { status: 409, headers: { 'Content-Type': 'application/problem+json', 'X-Correlation-ID': 'transfer-trace' } });
    };
    await assert.rejects(api.refundTransfer(id, 'reviewed'), error => {
      assert.equal(error.message.includes(denial), expected);
      assert.match(error.message, /Reference transfer-trace$/);
      assert.doesNotMatch(error.message, /provider-response-private/);
      return true;
    });
    assert.equal(sent, 1);
  }
});

test('unexpected refund receipts and route failures require manual reconciliation', async () => {
  for (const reply of [
    Response.json({ transferId: id, status: 'COMPLETED' }),
    Response.json({}, { status: 202 }),
    Response.json({ status: 404 }, { status: 404 }),
  ]) {
    let calls = 0;
    globalThis.fetch = async () => { calls++; return reply; };
    await assert.rejects(api.refundTransfer(id, 'checked'), /Refresh the transfer.*Reference /);
    assert.equal(calls, 1);
  }
});
