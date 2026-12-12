import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/features/exchanges/casePresentation.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { confirmedRelease, evidenceLabel, recoveryAvailability, recoveryLabel, reservationOutcomeLabel } =
  await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

test('settlement observations and recovery progress have separate labels', () => {
  assert.equal(evidenceLabel('UNKNOWN'), 'Being checked');
  assert.equal(evidenceLabel('FENCED'), 'Definitively failed');
  assert.equal(evidenceLabel('SETTLED'), 'Completed');
  assert.equal(recoveryLabel('OFFER_PENDING'), 'Recovery pending');
  assert.equal(recoveryLabel('WALLET_PENDING'), 'Recovery pending');
  assert.equal(recoveryLabel('COMPLETED'), 'Recovery completed');
});

test('availability reflects the service eligibility and caller permissions', () => {
  assert.equal(recoveryAvailability({ evidence: { eligibleForRecovery: false }, actions: { canRecover: false } }), 'Recovery currently unavailable');
  assert.equal(recoveryAvailability({ evidence: { eligibleForRecovery: true }, actions: { canRecover: false } }), 'Eligible · recovery permission required');
  assert.equal(recoveryAvailability({ evidence: { eligibleForRecovery: true }, actions: { canRecover: true } }), 'Eligible and authorized');
  assert.equal(recoveryAvailability({ evidence: { eligibleForRecovery: false, recovery: { status: 'COMPLETED' } }, actions: { canRecover: false } }), 'Recovery completed');
});

test('a confirmed release retains its exact decimal text while uncertain amounts stay hidden', () => {
  const releasedAmount = '123456789012345.6789';
  assert.equal(confirmedRelease(null), null);
  assert.equal(confirmedRelease({ status: 'WALLET_PENDING', releasedAmount, currency: 'NGN' }), null);
  assert.equal(confirmedRelease({ status: 'COMPLETED', releasedAmount: null, currency: 'NGN' }), null);
  assert.equal(confirmedRelease({ status: 'COMPLETED', releasedAmount, currency: 'NGN' }), releasedAmount + ' NGN');
  assert.equal(confirmedRelease({ status: 'COMPLETED', reservationOutcome: 'NO_FUNDS_RESERVED', releasedAmount: '0E-4', currency: 'NGN' }), null);
  assert.equal(reservationOutcomeLabel('FUNDS_RETURNED'), 'Funds returned to available balance');
  assert.equal(reservationOutcomeLabel('NO_FUNDS_RESERVED'), 'No funds were reserved');
});
