import { decimalUnits, sameStoredAmount, validIncludedAmounts } from '../../../shared/utils/matchAmount';

const chargeStates = ['NO_CHARGE', 'PENDING', 'WAIVED', 'COLLECTED', 'REFUND_PENDING', 'REFUNDED'] as const;
const holdStates = ['UNCONFIRMED', 'HELD', 'RECONCILING', 'RELEASED', 'BLOCKED', 'CONSUMED'] as const;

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
  quotedTerms?: { quoteId: string; sourceCurrency: string; targetCurrency: string; roundingEnabled: boolean;
    principal: string; proposedCharge: string; totalDebit: string; netReceipt: string;
    unspentSourceAmount: string; reason: string } | null;
  payment?: { status: typeof chargeStates[number]; collectedAmount: string; refundedAmount: string;
    waivedAmount: string; holdStatus?: typeof holdStates[number] | null } | null;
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

/** Check that the net receipt after all matcher fees is positive and cannot exceed the gross quote. */
function validReceipt(gross: unknown, net: unknown): boolean {
  const principal = decimalUnits(gross, 4, 15), receipt = decimalUnits(net, 4, 15);
  return principal !== null && receipt !== null && receipt > 0n && receipt <= principal;
}

/** Bind the optional quote and charge evidence to the same exchange. A proposed amount alone proves no posting. */
export function validPricing(value: Record<string, unknown>, quoteId: unknown): boolean {
  const { quotedTerms: terms, payment, amounts } = value;
  if (terms == null && payment == null) return true;
  if (!isObject(terms) || !isObject(payment) || !isObject(amounts) || typeof quoteId !== 'string' || !uuid.test(quoteId) || terms.quoteId !== quoteId
      || terms.sourceCurrency !== value.sourceCurrency || terms.targetCurrency !== value.targetCurrency
      || payment.sourceCurrency !== value.sourceCurrency || typeof terms.reason !== 'string'
      || !chargeStates.some(state => state === payment.status)
      || (payment.holdStatus != null && !holdStates.some(state => state === payment.holdStatus))
      || !isDecimal(terms.principal) || !isDecimal(terms.proposedCharge) || !isDecimal(terms.netReceipt)
      || !sameStoredAmount(terms.principal, amounts.quotedSourceAmount) || !validReceipt(amounts.quotedTargetAmount, terms.netReceipt)
      || !validIncludedAmounts(terms.totalDebit, terms.proposedCharge, terms.principal)
      || !validIncludedAmounts(amounts.requestedSourceAmount, terms.unspentSourceAmount, terms.totalDebit)) return false;
  const proposed = terms.proposedCharge;
  const charged = ['COLLECTED', 'REFUND_PENDING', 'REFUNDED'].includes(String(payment.status));
  return (sameStoredAmount(proposed, '0') === (payment.status === 'NO_CHARGE'))
    && (payment.status === 'NO_CHARGE' || (terms.roundingEnabled === true && terms.reason === 'ELIGIBLE'))
    && (!charged || value.currentOutcome === 'SETTLED')
    && sameStoredAmount(charged ? proposed : '0', payment.collectedAmount)
    && sameStoredAmount(payment.status === 'REFUNDED' ? proposed : '0', payment.refundedAmount)
    && sameStoredAmount(payment.status === 'WAIVED' ? proposed : '0', payment.waivedAmount);
}
