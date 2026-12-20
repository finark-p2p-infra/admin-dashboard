import { previewIncludedFee } from '../../fees/api/feesApi';
import { DepositApiError, depositRequest, isDefinitiveFirstRejection, matchesCollection, providerUnavailable,
  type Deposit, type PaymentSource, type PaymentStatus } from './depositsApi';
import { amountHint, matchAmountUnits, sameStoredAmount, validIncludedAmounts, type MinorUnits } from '../../../shared/utils/matchAmount';

type ConfirmedPricing = Omit<NonNullable<Deposit['pricing']>, 'posted'>;
export interface CreateDepositAttempt {
  userId: string; userLabel: string; key: string; currency: string; amount: string; confirmedPricing?: ConfirmedPricing;
  paymentSource?: PaymentSource;
}
export interface CreatedDeposit {
  depositId: string; depositReference: string; status: string; currency: string; amount: string;
  pricing?: Deposit['pricing']; paymentSource?: PaymentSource; paymentStatus?: PaymentStatus | null; simulated?: boolean;
}

/**
 * A same-key creation retry returns existing instructions before pricing. Only the exact price
 * refusal proves no instructions were issued after an earlier uncertain submission.
 */
export function canRestartDepositCreation(error: unknown, hadEarlierAttempt: boolean): error is DepositApiError {
  return isDefinitiveFirstRejection(error, hadEarlierAttempt)
    || (error instanceof DepositApiError && !error.ambiguous && error.status === 409 && error.confirmedRefusal
      && error.guidance !== providerUnavailable);
}

/** Start a fresh review with a new key. Replays must use the original saved instruction instead. */
export async function previewDeposit(draft: Omit<CreateDepositAttempt, 'key' | 'confirmedPricing'>, units: MinorUnits): Promise<CreateDepositAttempt> {
  const { currency, amount } = draft;
  if (matchAmountUnits(amount, units[currency]) === null) throw new Error(amountHint(currency, units[currency]));
  const { grossAmount, feeAmount, netAmount } = await previewIncludedFee('Deposit', currency, amount);
  return { ...draft, key: crypto.randomUUID(), confirmedPricing: { currency, grossAmount, feeAmount, netAmount } };
}

/** Preserve older manual attempts and reject invalid saved sources or contradictory reviewed amounts. */
export function validDepositPrice(attempt: CreateDepositAttempt): boolean {
  if (attempt.paymentSource !== undefined && attempt.paymentSource !== 'MANUAL' && attempt.paymentSource !== 'PROVIDER') return false;
  const price = attempt.confirmedPricing;
  return price === undefined || (!!price && price.currency === attempt.currency
    && sameStoredAmount(attempt.amount, price.grossAmount) && validIncludedAmounts(price.grossAmount, price.feeAmount, price.netAmount));
}

/** Validate a new instruction against the active Wallet catalogue without changing its decimal text. */
export async function createDeposit(attempt: CreateDepositAttempt, units: MinorUnits): Promise<CreatedDeposit> {
  const scale = units[attempt.currency];
  if (matchAmountUnits(attempt.amount, scale) === null) throw new Error(amountHint(attempt.currency, scale));
  return submitSavedDeposit(attempt);
}

/** Send the exact saved source, amount and key. A contradictory receipt must leave recovery available. */
export async function submitSavedDeposit(attempt: CreateDepositAttempt): Promise<CreatedDeposit> {
  if (!validDepositPrice(attempt)) throw new Error('Review the saved deposit price before continuing.');
  const { confirmedPricing, paymentSource } = attempt;
  const { body: value, correlationId } = await depositRequest('/api/v1/deposits', { method: 'POST', headers: {
    'Content-Type': 'application/json', 'X-User-ID': attempt.userId, 'Idempotency-Key': attempt.key,
  }, body: JSON.stringify({ currency: attempt.currency, amount: attempt.amount, confirmedPricing, paymentSource }) });
  const result = value as (Partial<CreatedDeposit> & { instructions?: unknown }) | null;
  if (!result || typeof result.depositId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.depositId)
      || (paymentSource === 'PROVIDER' ? result.paymentSource !== 'PROVIDER' || result.simulated !== true
        || !matchesCollection(result.status, result.paymentStatus) || result.instructions != null
        : (result.paymentSource !== undefined && result.paymentSource !== 'MANUAL') || result.paymentStatus != null || result.simulated === true)
      || typeof result.depositReference !== 'string' || !result.depositReference || result.depositReference === attempt.key
      || result.currency !== attempt.currency || !sameStoredAmount(attempt.amount, result.amount)
      || (confirmedPricing && (!result.pricing || !sameStoredAmount(confirmedPricing.feeAmount, result.pricing.feeAmount)
        || !sameStoredAmount(confirmedPricing.netAmount, result.pricing.netAmount)))
      || (result.pricing != null && (result.pricing.currency !== result.currency
        || !sameStoredAmount(attempt.amount, result.pricing.grossAmount)
        || !validIncludedAmounts(result.pricing.grossAmount, result.pricing.feeAmount, result.pricing.netAmount)
        || result.pricing.posted !== (result.status === 'COMPLETED')))
      || !result.status || !['INITIATED', 'PENDING', 'VERIFIED', 'CREDIT_PENDING', 'COMPLETED', 'FAILED', 'FAILED_REQUIRES_REVIEW', 'REJECTED'].includes(result.status)) {
    throw new Error('The deposit response was incomplete. Reference ' + correlationId);
  }
  return result as CreatedDeposit;
}
