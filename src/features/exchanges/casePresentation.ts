import type { CaseRecoveryStatus, OperationsExchangeCase, ReservationRecoveryOutcome, SettlementOutcome } from './api/operationsCasesApi';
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

/** Combine current eligibility and the caller's recovery capability for display. */
export function recoveryAvailability(caseDetail: OperationsExchangeCase): string {
  if (caseDetail.evidence.recovery?.status === 'COMPLETED') return 'Recovery completed';
  if (!caseDetail.evidence.eligibleForRecovery) return 'Recovery currently unavailable';
  return caseDetail.actions.canRecover ? 'Eligible and authorized' : 'Eligible · recovery permission required';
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

/** Present settlement and quote coverage, linking an uncertain submission to its saved quote. */
export function exchangeSubmissionNotice(outcome: ConfirmationOutcome, unallocatedSourceAmount: string) {
  if (outcome.kind === 'rejected') return { severity: 'warning' as const, message: outcome.message };
  if (outcome.kind === 'uncertain') return {
    severity: 'warning' as const,
    message: `${outcome.message} Open Exchange history to retry the original confirmation.`,
    path: `/transactions/review?view=history&quoteId=${encodeURIComponent(outcome.quoteId)}`,
    link: 'Exchange history',
  };

  const { status, batchId } = outcome.result;
  const details = { path: exchangeHistoryPath(batchId), link: 'View exchange' };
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
