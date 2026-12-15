import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadApi } from './load-api.mjs';

const { safeMessage, parseErrorBody, safeReference } = await loadApi('shared/http/apiErrors');

test('mixed-version validation maps, lists, strings and problems retain public field guidance only', () => {
  for (const [body, expected] of [
    [{ validationErrors: { amount: 'amount must be at least 0.01' }, errorCode: null }, /amount.*must be at least 0.01/],
    [{ errors: [{ field: 'firstName', message: 'must not be blank' }] }, /firstName.*must not be blank/],
    [{ details: ['amount: amount must be greater than zero'] }, /amount.*must be greater than zero/],
    [{ details: ['matchId: must not be null'] }, /matchId.*must not be null/],
    [{ title: 'Validation failed', detail: 'amount must not be null' }, /amount.*must not be null/],
    [{ validationErrors: { expectedReceiveAmount: 'expectedReceiveAmount is required',
      expiresAt: 'expiresAt must be in the future' } }, /expectedReceiveAmount.*required.*expiresAt.*in the future/],
    [{ validationErrors: { expiresAt: 'private', private: 'secret' } }, /expiresAt.*Check this value/],
  ]) {
    const message = safeMessage(body, 400, 'Fallback');
    assert.match(message, expected);
    assert.doesNotMatch(message, /private|secret/);
  }
});

test('malformed and conflicting replies never create public evidence', () => {
  for (const raw of ['not JSON', '[{}]', '{"code":null,"code":null}', '{"a":[{"x":2,"\\u0078":3}]}']) {
    assert.equal(parseErrorBody(raw), null);
  }
  assert.deepEqual(parseErrorBody('{"data":[{"x":"}{"},{"x":1}]}'), { data: [{ x: '}{' }, { x: 1 }] });
  for (const body of [
    { status: 400, code: 'USER_ALREADY_EXISTS' }, { code: 'USER_ALREADY_EXISTS', errorCode: 'OTHER' },
    { detail: 'provider error' }, { message: 'Bearer secret' }, { message: { reason: 'secret' } },
  ]) assert.equal(safeMessage(body, 409, 'Fallback'), 'Fallback');
});

test('unsafe or ambiguous trace headers never displace the locally generated reference', () => {
  for (const trace of ['abc,def', 'Bearer token', 'copy-retry-key', 'eyJtoken.part.signature', 'a'.repeat(129)]) {
    assert.equal(safeReference(new Response(null, { headers: { 'X-Correlation-ID': trace } }), 'local', 'retry-key'), 'local');
  }
});
