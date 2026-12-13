/** Matching's terminal states apply separately to the target and to the original request. */
const coverage = ['UNMATCHED', 'PARTIALLY_SETTLED', 'SETTLED'] as const;
const pending = ['PROCESSING', 'REQUIRES_REVIEW', 'RECOVERY_PENDING'] as const;
export const recoveryOutcomes = ['FUNDS_RETURNED', 'NO_FUNDS_RESERVED', 'RECOVERY_PENDING', 'SETTLEMENT_VERIFIED'] as const;
export type RecoveryOutcome = typeof recoveryOutcomes[number];

/** Gross principal from Matching. A direct batch has a target request and no source budget. */
export interface ExchangeAmounts {
  sourceCurrency: string;
  targetCurrency: string;
  requestedSourceAmount?: string | null;
  requestedTargetAmount?: string | null;
  quotedSourceAmount?: string | null;
  quotedTargetAmount?: string | null;
  settledSourceAmount: string;
  settledTargetAmount: string;
  unquotedSourceAmount?: string | null;
  unsettledSourceAmount?: string | null;
  unfulfilledSourceAmount?: string | null;
  remainingTargetAmount: string;
}

/** Older Matching releases omit these fields. Coverage is provisional until Matching confirms the outcome. */
export interface ExchangeOutcome {
  currentOutcome?: typeof pending[number] | typeof coverage[number];
  requestCoverage?: typeof coverage[number] | null;
  amounts?: ExchangeAmounts;
}

export const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const decimal = /^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

/** Validate a nonnegative service decimal without converting it to floating point. */
export function isDecimal(value: unknown): value is string { return typeof value === 'string' && decimal.test(value); }

/** Check objects before reading untrusted service fields. */
export function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** Reject unknown or contradictory leg decisions before showing a release or verified settlement. */
export function validRecovery({ status, resolution, recoveryOutcome }: Record<string, unknown>): boolean {
  if (resolution != null && recoveryOutcome != null && resolution !== recoveryOutcome) return false;
  const decision = recoveryOutcome ?? resolution;
  if (decision == null) return true;
  if (!recoveryOutcomes.some(code => code === decision) || status === 'SKIPPED') return false;
  if (status === 'REJECTED') return decision === 'FUNDS_RETURNED';
  return (status === 'SETTLED') === (decision === 'SETTLEMENT_VERIFIED');
}

/** Validate one complete enhanced result or accept a legacy payload. Quoted and direct requests use different units. */
export function validExchangeOutcome(value: Record<string, unknown>, quoted: boolean): boolean {
  const { currentOutcome, requestCoverage, amounts } = value;
  if (currentOutcome === undefined && requestCoverage === undefined && amounts === undefined) return true;
  if (pending.some(code => code === currentOutcome)) {
    if (requestCoverage != null) return false;
  } else if (!coverage.some(code => code === currentOutcome) || !coverage.some(code => code === requestCoverage)) {
    return false;
  }
  if (!isObject(amounts) || amounts.sourceCurrency !== value.sourceCurrency || amounts.targetCurrency !== value.targetCurrency
      || !isDecimal(amounts.settledSourceAmount) || !isDecimal(amounts.settledTargetAmount)
      || !isDecimal(amounts.remainingTargetAmount)) return false;
  const quoteFields = ['requestedSourceAmount', 'quotedSourceAmount', 'quotedTargetAmount',
    'unquotedSourceAmount', 'unsettledSourceAmount', 'unfulfilledSourceAmount'];
  return quoted
    ? amounts.requestedTargetAmount == null && quoteFields.every(key => isDecimal(amounts[key]))
    : isDecimal(amounts.requestedTargetAmount) && quoteFields.every(key => amounts[key] == null);
}
