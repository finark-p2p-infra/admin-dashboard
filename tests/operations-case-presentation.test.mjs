import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/features/exchanges/casePresentation.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const { caseActionCopy, caseActionNotice, confirmedRelease, evidenceLabel, recoveryAvailability, recoveryLabel, reservationOutcomeLabel } =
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

test('action labels and confirmation effects separate the administrative and financial decisions', () => {
  assert.match(caseActionCopy('REVIEW_DISPATCH').effect, /No money moves/);
  assert.match(caseActionCopy('RECOVER_RESERVATION').effect, /late reservation/);
  assert.match(caseActionCopy('RECOVER_CLAIM').effect, /Inactive offers stay inactive/);
  assert.match(caseActionCopy('RECOVER_CLAIM', 'WALLET_PENDING').effect, /without repeating/);
  assert.match(caseActionCopy('STOP_SETTLEMENT').effect, /does not release funds/);
  assert.match(caseActionCopy('RECONCILE_SETTLEMENT').effect, /does not move funds/);
  assert.equal(caseActionCopy('RECOVER_RELEASE').label, 'Resume recovery');
  assert.match(caseActionCopy('COMPENSATE').effect, /Wallet fence and zero retained fees/);
  assert.equal(caseActionCopy('COMPENSATE', 'WALLET_PENDING').label, 'Resume recovery');
});

test('restriction messages distinguish settlement-only stops, conflicting evidence and inability to act', () => {
  for (const [reason, message] of [
    ['STOPPED_BEFORE_DISPATCH', /No funds were released/],
    ['PERMISSION_REQUIRED', /permission/],
    ['DISPATCH_ACTIVE', /still processing/],
    ['EVIDENCE_CONFLICT', /conflicts/],
    ['SETTLEMENT_UNCONFIRMED', /unconfirmed/],
    ['EVIDENCE_UNVERIFIED', /could not verify/],
    ['RECOVERY_UNAVAILABLE', /service is unavailable/],
    ['SETTLED', /Exchange settled/],
  ]) {
    assert.match(recoveryAvailability({ actions: { available: [], reason }, evidence: {} }), message);
  }
});

test('only a confirmed receipt for this recovery can supersede a pending result', () => {
  const pending = { recovery: { recoveryId: 'original', status: 'OFFER_PENDING' } };
  const confirmed = { recoveryId: 'original', status: 'COMPLETED', releasedAmount: '10000.0000', currency: 'NGN' };
  assert.match(caseActionNotice(pending).message, /Offer confirmation is pending/);
  assert.match(caseActionNotice(pending, { ...confirmed, recoveryId: 'other' }).message, /pending/);
  assert.match(caseActionNotice(pending, { ...confirmed, status: 'WALLET_PENDING' }).message, /Wallet confirmation is pending/);
  assert.match(caseActionNotice(pending, confirmed).message, /Returned 10000.0000 NGN/);
  assert.match(caseActionNotice({ recovery: { ...confirmed, reservationOutcome: 'NO_FUNDS_RESERVED', releasedAmount: '0' } }).message,
    /No funds were reserved/);
  assert.match(caseActionNotice({ outcome: 'STOPPED_BEFORE_DISPATCH' }).message, /remains held/);
  assert.match(caseActionNotice({ outcome: 'REQUIRES_REVIEW' }).message, /No funds moved/);
  assert.match(caseActionNotice({ outcome: 'RECONCILED' }).message, /already completed/);
});
