import { depositRequest, type Deposit } from './depositsApi';
import { amountHint, matchAmountUnits, sameStoredAmount, validIncludedAmounts, type MinorUnits } from '../../../shared/utils/matchAmount';

export interface CreateDepositAttempt { userId: string; userLabel: string; key: string; currency: string; amount: string }
export interface CreatedDeposit { depositId: string; depositReference: string; status: string; currency: string; amount: string; pricing?: Deposit['pricing'] }

/** Validate a new instruction against the active Wallet catalogue without changing its decimal text. */
export async function createDeposit(attempt: CreateDepositAttempt, units: MinorUnits): Promise<CreatedDeposit> {
  const scale = units[attempt.currency];
  if (matchAmountUnits(attempt.amount, scale) === null) throw new Error(amountHint(attempt.currency, scale));
  return submitSavedDeposit(attempt);
}

/** Send the saved amount and key unchanged. A contradictory receipt must leave recovery available. */
export async function submitSavedDeposit(attempt: CreateDepositAttempt): Promise<CreatedDeposit> {
  const { body: value, correlationId } = await depositRequest('/api/v1/deposits', { method: 'POST', headers: {
    'Content-Type': 'application/json', 'X-User-ID': attempt.userId, 'Idempotency-Key': attempt.key,
  }, body: JSON.stringify({ currency: attempt.currency, amount: attempt.amount }) });
  const result = value as Partial<CreatedDeposit> | null;
  if (!result || typeof result.depositId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.depositId)
      || typeof result.depositReference !== 'string' || !result.depositReference || result.depositReference === attempt.key
      || result.currency !== attempt.currency || !sameStoredAmount(attempt.amount, result.amount)
      || (result.pricing != null && (result.pricing.currency !== result.currency
        || !sameStoredAmount(attempt.amount, result.pricing.grossAmount)
        || !validIncludedAmounts(result.pricing.grossAmount, result.pricing.feeAmount, result.pricing.netAmount)
        || result.pricing.posted !== (result.status === 'COMPLETED')))
      || !result.status || !['INITIATED', 'PENDING', 'VERIFIED', 'CREDIT_PENDING', 'COMPLETED', 'FAILED', 'FAILED_REQUIRES_REVIEW', 'REJECTED'].includes(result.status)) {
    throw new Error('The deposit response was incomplete. Reference ' + correlationId);
  }
  return result as CreatedDeposit;
}
