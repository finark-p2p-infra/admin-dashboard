import { apiRequest } from '../../../shared/http/apiErrors';
import { parseFinancialEvidence } from '../../fees/api/feesApi';
import { sameStoredAmount, validIncludedAmounts } from '../../../shared/utils/matchAmount';
import { isDecimal as decimal, isObject as object, recoveryOutcomes, uuid, validExchangeOutcome, validRecovery,
  type ExchangeOutcome, type RecoveryOutcome } from './exchangeOutcome';

const executionStatuses = ['PENDING', 'PARTIALLY_SETTLED', 'UNMATCHED', 'REQUIRES_REVIEW', 'SETTLED'] as const;
const settlementStatuses = ['PENDING', 'UNMATCHED', 'PARTIALLY_SETTLED', 'SETTLED'] as const;
/** Matching filters on current outcomes while retaining the original execution in status. */
export const exchangeResolutions = [...executionStatuses, ...recoveryOutcomes, 'MIXED_RECOVERY'] as const;
const chargeStates = ['NO_CHARGE', 'PENDING', 'WAIVED', 'COLLECTED', 'REFUND_PENDING', 'REFUNDED'] as const;
const holdStates = ['UNCONFIRMED', 'HELD', 'RECONCILING', 'RELEASED', 'BLOCKED', 'CONSUMED'] as const;

/** A leg with exact amounts and an optional recovery or settlement decision. */
export interface AdminExchangeLeg {
  matchId: string; offerId: string; creatorUserId: string; matchedAmount: string;
  counterAmount: string; rate: string; status: string; transactionId: string | null;
  resolution?: RecoveryOutcome | null;
  recoveryOutcome?: RecoveryOutcome | null;
  /** The winning settlement audit's observed state, when available. */
  beforeReconciliation?: 'REQUIRES_REVIEW' | 'DISPATCH_PENDING' | null;
}
/** A durable exchange with target-currency totals. Older Matching responses omit resolution. */
export interface AdminExchange extends ExchangeOutcome {
  quotedTerms?: { principal: string; proposedCharge: string; totalDebit: string; netReceipt: string;
    unspentSourceAmount: string; reason: string } | null;
  payment?: { status: typeof chargeStates[number]; collectedAmount: string; refundedAmount: string;
    waivedAmount: string; holdStatus?: typeof holdStates[number] | null } | null;
  batchId: string; userId: string; quoteId: string | null; createdAt: string; status: typeof executionStatuses[number];
  resolution?: typeof exchangeResolutions[number];
  /** Matching reports target coverage only when a manual resolution closed the queue. */
  settlementStatus?: typeof settlementStatuses[number];
  sourceCurrency: string; targetCurrency: string; requestedAmount: string; allocatedAmount: string;
  remainingAmount: string; requestedSourceAmount: string | null; quotedSourceAmount: string | null;
  unallocatedSourceAmount: string | null; quotedTargetAmount: string | null; legs?: AdminExchangeLeg[];
}
export interface ExchangePage { content: AdminExchange[]; page: number; size: number; totalElements: number; totalPages: number }
export interface ExchangeFilters { userId?: string; status?: string; page?: number; size?: number; fromDate?: string; toDate?: string }

/** Bind the optional quote and charge evidence to the same exchange. A proposed amount alone proves no posting. */
function validPricing(value: Record<string, unknown>): boolean {
  const { quotedTerms: terms, payment, amounts } = value;
  if (terms == null && payment == null) return true;
  if (!object(terms) || !object(payment) || !object(amounts) || !value.quoteId || terms.quoteId !== value.quoteId
      || terms.sourceCurrency !== value.sourceCurrency || terms.targetCurrency !== value.targetCurrency
      || payment.sourceCurrency !== value.sourceCurrency || typeof terms.reason !== 'string'
      || !chargeStates.some(state => state === payment.status)
      || (payment.holdStatus != null && !holdStates.some(state => state === payment.holdStatus))
      || !decimal(terms.principal) || !decimal(terms.proposedCharge) || !decimal(terms.netReceipt)
      || !sameStoredAmount(terms.principal, amounts.quotedSourceAmount) || !sameStoredAmount(terms.netReceipt, amounts.quotedTargetAmount)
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

/** Validate execution, operational resolution and customer outcome independently, including recovery evidence on each detail leg. */
function exchange(value: unknown, detail: boolean): value is AdminExchange {
  if (!object(value) || typeof value.batchId !== 'string' || !uuid.test(value.batchId)
      || typeof value.userId !== 'string' || !uuid.test(value.userId)
      || !(value.quoteId === null || (typeof value.quoteId === 'string' && uuid.test(value.quoteId)))
      || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))
      || !executionStatuses.some(status => status === value.status)
      || (value.resolution !== undefined && !exchangeResolutions.some(outcome => outcome === value.resolution))
      || (value.settlementStatus !== undefined && !settlementStatuses.some(status => status === value.settlementStatus))
      || typeof value.sourceCurrency !== 'string' || typeof value.targetCurrency !== 'string'
      || !validExchangeOutcome(value, value.quoteId !== null) || !validPricing(value)
      || !['requestedAmount', 'allocatedAmount', 'remainingAmount'].every(key => decimal(value[key]))) return false;
  for (const key of ['requestedSourceAmount','quotedSourceAmount','unallocatedSourceAmount','quotedTargetAmount']) {
    if (value[key] !== null && value[key] !== undefined && !decimal(value[key])) return false;
  }
  return !detail || (Array.isArray(value.legs) && value.legs.every(leg => object(leg)
    && typeof leg.matchId === 'string' && uuid.test(leg.matchId)
    && typeof leg.offerId === 'string' && uuid.test(leg.offerId)
    && typeof leg.creatorUserId === 'string' && uuid.test(leg.creatorUserId)
    && validRecovery(leg)
    && (leg.beforeReconciliation == null || (leg.resolution === 'SETTLEMENT_VERIFIED'
      && (leg.beforeReconciliation === 'REQUIRES_REVIEW' || leg.beforeReconciliation === 'DISPATCH_PENDING')))
    && typeof leg.status === 'string' && (leg.transactionId === null || (typeof leg.transactionId === 'string' && uuid.test(leg.transactionId)))
    && decimal(leg.matchedAmount) && decimal(leg.counterAmount) && decimal(leg.rate)));
}
/** Read exact exchange history and preserve the reference for unverifiable evidence. */
function request(path: string) {
  return apiRequest(path, { service: 'Matching', init: { method: 'GET' }, parse: parseFinancialEvidence, expectedStatus: 200 });
}
/** Search durable exchanges using optional filters and bounded server pagination. */
export async function searchAdminExchanges(filters: ExchangeFilters = {}): Promise<ExchangePage> {
  const params = new URLSearchParams();
  if (filters.userId) { if (!uuid.test(filters.userId)) throw new Error('Enter a valid user ID.'); params.set('userId', filters.userId); }
  if (filters.status) params.set('status', filters.status);
  if (filters.fromDate) params.set('fromDate', filters.fromDate);
  if (filters.toDate) params.set('toDate', filters.toDate);
  params.set('page', String(filters.page ?? 0)); params.set('size', String(filters.size ?? 20));
  const { body: result, correlationId } = await request(`/internal/admin/exchanges?${params}`);
  if (!object(result) || !Array.isArray(result.content) || !result.content.every(item => exchange(item, false))) throw new Error('The Matching service returned an invalid exchange list. Reference ' + correlationId);
  const ints = ['page', 'size', 'totalElements', 'totalPages'].map(key => Number(result[key]));
  if (!ints.every(n => Number.isSafeInteger(n) && n >= 0) || ints[1] === 0) throw new Error('The Matching service returned invalid pagination.');
  return {content: result.content as AdminExchange[], page: ints[0], size: ints[1], totalElements: ints[2], totalPages: ints[3]};
}
/** Load the durable exchange and all its legs by reference. */
export async function getAdminExchange(id: string): Promise<AdminExchange> {
  if (!uuid.test(id)) throw new Error('Enter a valid exchange ID.');
  const { body: result, correlationId } = await request(`/internal/admin/exchanges/${id}`);
  if (!exchange(result, true) || result.batchId !== id) throw new Error('The Matching service returned invalid exchange details. Reference ' + correlationId);
  return result;
}
