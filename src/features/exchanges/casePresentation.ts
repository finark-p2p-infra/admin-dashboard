import type { CaseRecoveryStatus, OperationsExchangeCase, SettlementOutcome } from './api/operationsCasesApi';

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

/** Return the service-confirmed release in its original currency and precision. */
export function confirmedRelease(recovery: OperationsExchangeCase['evidence']['recovery']): string | null {
  return recovery?.status === 'COMPLETED' && recovery.releasedAmount !== null
    ? `${recovery.releasedAmount} ${recovery.currency}`
    : null;
}

/** Present an optional service status or decision code as readable text. */
export function readableCaseCode(value: string | null): string {
  return value ? value.toLowerCase().replaceAll('_', ' ').replace(/^./, character => character.toUpperCase()) : 'Unavailable';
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
