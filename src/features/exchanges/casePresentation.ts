import type { CaseAction, CaseActionReceipt, CaseRecoveryStatus, OperationsExchangeCase, ReservationRecoveryOutcome, SettlementOutcome } from './api/operationsCasesApi';
import type { ConfirmationOutcome } from './api/exchangeConfirmations';

const evidenceLabels: Record<SettlementOutcome, string> = {
  SETTLED: 'Completed',
  FENCED: 'Definitively failed',
  UNKNOWN: 'Being checked',
};

/** Describe the Settlement observation independently of recovery progress. */
export function evidenceLabel(outcome: SettlementOutcome): string {
  return evidenceLabels[outcome];
}

/** Describe durable recovery progress without treating a pending release as confirmed. */
export function recoveryLabel(status: CaseRecoveryStatus): string {
  return status === 'COMPLETED' ? 'Recovery completed' : 'Recovery pending';
}

const caseReasons: Record<string, string> = {
  PERMISSION_REQUIRED: 'You need recovery permission to act on this case.',
  DISPATCH_ACTIVE: 'Matching is still processing this request. Refresh evidence after it finishes.',
  EVIDENCE_UNVERIFIED: 'Matching could not verify the original exchange and its hold. The case remains under review.',
  SETTLEMENT_UNCONFIRMED: 'Settlement is unconfirmed. A release requires a Wallet fence and proof that no fees were retained.',
  EVIDENCE_CONFLICT: 'The evidence conflicts. The case remains held until the discrepancy is resolved.',
  RECOVERY_UNAVAILABLE: 'This recovery service is unavailable. Check the service configuration and refresh evidence.',
  STOPPED_BEFORE_DISPATCH: 'Settlement stopped before dispatch. The case remains held. No funds were released.',
  SETTLED: 'Exchange settled. No recovery is needed.',
  RECOVERY_COMPLETED: 'Recovery completed',
};

/** Explain Matching's current decision. Older servers report only the reservation and compensation flags. */
export function recoveryAvailability(caseDetail: OperationsExchangeCase): string {
  const { reason, available } = caseDetail.actions;
  if (reason) return caseReasons[reason] ?? 'This action is unavailable. Refresh the case evidence.';
  if (caseDetail.evidence.recovery?.status === 'COMPLETED') return 'Recovery completed';
  if (available) return available.length ? 'Eligible and authorized' : 'No action is currently available.';
  if (!caseDetail.evidence.eligibleForRecovery) return 'Recovery currently unavailable';
  return caseDetail.actions.canRecover ? 'Eligible and authorized' : 'Eligible · recovery permission required';
}

/** Describe one manual command before confirmation, making financial and administrative effects explicit. */
export function caseActionCopy(action: CaseAction, step?: CaseRecoveryStatus) {
  const recover = step ? 'Resume recovery' : 'Recover funds';
  switch (action) {
    case 'REVIEW_DISPATCH': return {
      label: 'Move to review',
      effect: 'Take the interrupted request out of processing. No money moves. Any recovery requires a separate decision.',
    };
    case 'RECOVER_RESERVATION': return {
      label: recover,
      effect: 'Cancel the original reservation and return any held funds to the matcher’s available balance. A late reservation will be blocked.',
    };
    case 'RECOVER_CLAIM': return {
      label: step ? recover : 'Resolve claim and recover funds',
      effect: step === 'WALLET_PENDING'
        ? 'Offer confirmed its decision. Resume the return of the matcher’s held funds without repeating the offer action.'
        : 'Resolve the original offer claim, then return the matcher’s hold once Offer confirms. Inactive offers stay inactive and maker funds remain protected.',
    };
    case 'STOP_SETTLEMENT': return {
      label: 'Stop settlement',
      effect: 'Prevent this transaction from being sent to Wallet if Settlement verifies it never went out. The case stays held. This does not release funds or create a Wallet fence.',
    };
    case 'RECONCILE_SETTLEMENT': return {
      label: 'Reconcile settlement',
      effect: 'Verify Wallet’s existing settlement and update the exchange record. This does not move funds again.',
    };
    case 'RECOVER_RELEASE': return {
      label: 'Resume recovery',
      effect: 'Check the original Wallet release after Offer rejected the claim. Return the matcher’s hold only if the release is still outstanding.',
    };
    case 'COMPENSATE': return {
      label: recover,
      effect: 'Matching verified a Wallet fence and zero retained fees. ' + (step === 'WALLET_PENDING'
        ? 'Offer confirmed its decision. Resume the return of the matcher’s hold. Any maker payout is separate.'
        : 'Resolve the original offer claim and return the matcher’s hold to their available balance. Active offers regain capacity. Any maker payout is separate.'),
    };
  }
}

/** Describe only a confirmed effect. A later read can supersede pending progress for the same recovery. */
export function caseActionNotice(receipt: CaseActionReceipt, current?: OperationsExchangeCase['evidence']['recovery']) {
  if ('outcome' in receipt) {
    switch (receipt.outcome) {
      case 'REQUIRES_REVIEW': return { severity: 'info', message: 'Moved to review. No funds moved. Choose any further action separately.' } as const;
      case 'STOPPED_BEFORE_DISPATCH': return { severity: 'warning', message: caseReasons.STOPPED_BEFORE_DISPATCH } as const;
      case 'RECONCILED': return { severity: 'success', message: 'Exchange reconciled. Wallet had already completed settlement.' } as const;
    }
  }
  const recovery = receipt.recovery.status !== 'COMPLETED' && current?.recoveryId === receipt.recovery.recoveryId
    ? current : receipt.recovery;
  if (recovery.status !== 'COMPLETED') {
    const service = recovery.status === 'OFFER_PENDING' ? 'Offer' : 'Wallet';
    return { severity: 'info', message: `${service} confirmation is pending. Refresh evidence before resuming recovery.` } as const;
  }
  if (recovery.reservationOutcome === 'NO_FUNDS_RESERVED') return { severity: 'success', message: 'No funds were reserved.' } as const;
  return { severity: 'success', message: `Returned ${confirmedRelease(recovery)} to the customer's available balance.` } as const;
}

/** Represent both completed reservation outcomes in operator-facing language. */
export function reservationOutcomeLabel(outcome: ReservationRecoveryOutcome): string {
  return outcome === 'FUNDS_RETURNED' ? 'Funds returned to available balance' : 'No funds were reserved';
}

/** Return the service-confirmed release in its original currency and precision when funds were returned. */
export function confirmedRelease(recovery: OperationsExchangeCase['evidence']['recovery']): string | null {
  return recovery?.status === 'COMPLETED' && recovery.reservationOutcome !== 'NO_FUNDS_RESERVED' && recovery.releasedAmount !== null
    ? `${recovery.releasedAmount} ${recovery.currency}`
    : null;
}

/** Present an optional service status or decision code as readable text. */
export function readableCaseCode(value: string | null): string {
  return value ? value.toLowerCase().replaceAll('_', ' ').replace(/^./, character => character.toUpperCase()) : 'Unavailable';
}

/** Open the exchange directly in the Needs Review history, including results outside the first page. */
export function exchangeHistoryPath(batchId: string): string {
  return `/transactions/review?view=history&batchId=${encodeURIComponent(batchId)}`;
}

/** Describe the current outcome and any confirmed single-offer recovery. Keep the original quote link for uncertain writes. */
export function exchangeSubmissionNotice(outcome: ConfirmationOutcome, unallocatedSourceAmount: string) {
  if (outcome.kind === 'rejected') return { severity: 'warning' as const, message: outcome.message };
  if (outcome.kind === 'uncertain') return {
    severity: 'warning' as const,
    message: `${outcome.message} Open Exchange history to retry the original confirmation.`,
    path: `/transactions/review?view=history&quoteId=${encodeURIComponent(outcome.quoteId)}`,
    link: 'Exchange history',
  };

  const { status, batchId, currentOutcome, requestCoverage, amounts, legs, payment } = outcome.result;
  const details = { path: exchangeHistoryPath(batchId), link: 'View exchange' };
  if (currentOutcome && amounts) {
    const warning = { ...details, severity: 'warning' as const };
    switch (currentOutcome) {
      case 'REQUIRES_REVIEW': return { ...warning, message: 'Exchange requires review.' };
      case 'RECOVERY_PENDING': return { ...warning, message: 'Recovery is awaiting confirmation.' };
      case 'PROCESSING': return { ...warning, message: legs.some(leg => leg.status === 'DISPATCH_PENDING')
        ? 'Exchange is awaiting confirmation.' : 'Exchange is processing.' };
      case 'SETTLED':
        if (payment?.status === 'PENDING') return { ...warning, message: 'Trades settled. Check the rounding hold in Exchange history.' };
        return requestCoverage === 'SETTLED' || payment?.status === 'COLLECTED'
        ? { ...details, severity: 'success' as const, message: 'Exchange settled.' }
        : { ...warning, message: `Quote settled. ${amounts.unquotedSourceAmount} ${amounts.sourceCurrency} was outside the quote.` };
      case 'PARTIALLY_SETTLED': return { ...warning, message: `Exchange partially settled. ${amounts.remainingTargetAmount} ${amounts.targetCurrency} remains unfilled.` };
      case 'UNMATCHED': {
        const leg = legs.length === 1 ? legs[0] : undefined;
        const recovery = leg?.recoveryOutcome === 'FUNDS_RETURNED'
          ? ` ${leg.counterAmount} ${amounts.sourceCurrency} was returned to the available balance.`
          : leg?.recoveryOutcome === 'NO_FUNDS_RESERVED' ? ' No funds were reserved.' : '';
        return { ...warning, message: `No offers settled.${recovery}` };
      }
    }
  }

  // Older Matching versions report only target status. Use the submitted quote for its original shortfall.
  if (status === 'SETTLED' && /^0(?:\.0+)?(?:[eE][+-]?\d+)?$/.test(unallocatedSourceAmount)) {
    return { ...details, severity: 'success' as const, message: 'Exchange settled.' };
  }

  const message = status === 'PARTIALLY_SETTLED' || status === 'SETTLED' ? 'Exchange partially settled.'
    : status === 'UNMATCHED' ? 'No offers settled for this exchange.'
    : status === 'REQUIRES_REVIEW' ? 'Exchange requires review.'
    : 'Exchange settlement is pending.';
  return { ...details, severity: 'warning' as const, message };
}

/** Present a recorded timestamp in the dashboard user's timezone. */
export function caseDate(value: string): string {
  return new Date(value).toLocaleString();
}

/** Present case age from the observed service value, without assuming a review deadline. */
export function caseAge(ageSeconds: number): string {
  const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto', style: 'short' });
  if (ageSeconds < 60) return relative.format(-ageSeconds, 'second');
  if (ageSeconds < 3_600) return relative.format(-Math.floor(ageSeconds / 60), 'minute');
  if (ageSeconds < 86_400) return relative.format(-Math.floor(ageSeconds / 3_600), 'hour');
  return relative.format(-Math.floor(ageSeconds / 86_400), 'day');
}
