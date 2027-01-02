import { isSafeReference } from '../../../shared/http/apiErrors';
import { rehearsal } from '../../../shared/fullAmount';
import type { AdminSession } from '../../session/sessionApi';
import { customerId, profileGrants, walletGrants } from '../../users-wallets/api/usersApi';
import { feePricingPermission, previewIncludedFee, simulateFee } from '../../fees/api/feesApi';
import { DepositApiError, depositGrants, depositRequest, priceChanged, isDefinitiveFirstRejection, matchesCollection, providerUnavailable,
  type Deposit, type PaymentSource, type PaymentStatus } from './depositsApi';
import { amountHint, matchAmountUnits, sameStoredAmount, validIncludedAmounts, type MinorUnits } from '../../../shared/utils/matchAmount';

type ConfirmedPricing = Omit<NonNullable<Deposit['pricing']>, 'posted'>;
export interface CreateDepositAttempt {
  userId: string; userLabel?: string; key: string; currency: string; amount: string; confirmedPricing?: ConfirmedPricing;
  paymentSource?: PaymentSource; externalBankReference?: string;
}
export interface CreatedDeposit {
  depositId: string; depositReference: string; status: string; currency: string; amount: string;
  createdAt?: string; pricing?: Deposit['pricing']; paymentSource?: PaymentSource; paymentStatus?: PaymentStatus | null; simulated?: boolean;
}

/**
 * A same-key creation retry returns existing instructions before pricing. Only the exact price
 * refusal proves no instructions were issued after an earlier uncertain submission.
 */
export function canRestartDepositCreation(error: unknown, hadEarlierAttempt: boolean): error is DepositApiError {
  return isDefinitiveFirstRejection(error, hadEarlierAttempt)
    || (error instanceof DepositApiError && !error.ambiguous && error.status === 409 && error.confirmedRefusal
      && error.guidance === priceChanged);
}

export const depositCurrencies = ['CAD', 'NGN'];
export const simulatedDeposits = rehearsal || (import.meta.env.MODE === 'fee-history-verification'
  && import.meta.env.VITE_DEPOSIT_SIMULATION_ENABLED === 'true');

/** Require the exact creation grant and every read needed to review the customer, Wallet and fee. */
export function canCreateDeposit(session: AdminSession): boolean {
  return Boolean(session.csrf) && [depositGrants.create, profileGrants.read, walletGrants.balances, feePricingPermission]
    .every(grant => session.permissions.includes(grant));
}

type Draft = Omit<CreateDepositAttempt, 'key' | 'confirmedPricing'>;

/** Only manual instructions may include a bank reference. */
function validSelection({ userId, currency, paymentSource, externalBankReference: reference }: Draft) {
  return customerId.test(userId) && depositCurrencies.includes(currency)
    && (paymentSource === 'PROVIDER' ? reference === undefined : paymentSource === 'MANUAL'
      && (reference === undefined || (typeof reference === 'string' && reference === reference.trim()
        && reference.length > 0 && reference.length <= 120 && !/\p{Cc}/u.test(reference))));
}

/** Start a fresh review with a new key. Replays use the saved instruction without fetching another price. */
export async function previewDeposit(draft: Draft, units: MinorUnits, session?: AdminSession,
  signal?: AbortSignal): Promise<CreateDepositAttempt> {
  const { currency, amount } = draft;
  if (matchAmountUnits(amount, units[currency]) === null) throw new Error(amountHint(currency, units[currency]));
  if (!rehearsal) {
    if (!session || !canCreateDeposit(session)) throw new DepositApiError('Access denied.', 403);
    if (!validSelection(draft) || (draft.paymentSource === 'PROVIDER' && !simulatedDeposits)) {
      throw new Error('Review the customer and payment source.');
    }
    const price = await simulateFee({ type: 'Deposit', currency, amount, receiveCurrency: '', receiveAmount: '' },
      units, session, signal ?? new AbortController().signal);
    return { ...draft, key: crypto.randomUUID(), confirmedPricing: {
      currency, grossAmount: price.gross, feeAmount: price.fee, netAmount: price.net,
    } };
  }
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

/** Reject invalid saved instructions before display or retry. The original terms survive a configuration change. */
export function validSavedDeposit(attempt: CreateDepositAttempt): boolean {
  return Boolean(attempt) && typeof attempt.key === 'string' && customerId.test(attempt.key)
    && typeof attempt.userId === 'string' && typeof attempt.currency === 'string' && validSelection(attempt)
    && matchAmountUnits(attempt.amount, 4) !== null && Boolean(attempt.confirmedPricing) && validDepositPrice(attempt);
}

/** Check new instructions against the active catalogue. Simulation requires explicit local opt-in. */
export async function createDeposit(attempt: CreateDepositAttempt, units: MinorUnits, session?: AdminSession): Promise<CreatedDeposit> {
  const scale = units[attempt.currency];
  if (matchAmountUnits(attempt.amount, scale) === null) throw new Error(amountHint(attempt.currency, scale));
  if (!rehearsal && attempt.paymentSource === 'PROVIDER' && !simulatedDeposits) throw new Error(providerUnavailable);
  return submitSavedDeposit(attempt, session);
}

/** Require source evidence and matching manual instructions before retiring the administrator key. */
function matchesReceipt(receipt: Partial<CreatedDeposit> & { instructions?: unknown }, attempt: CreateDepositAttempt) {
  if (typeof receipt.createdAt !== 'string' || !Number.isFinite(Date.parse(receipt.createdAt))
    || receipt.paymentSource !== attempt.paymentSource || typeof receipt.depositReference !== 'string'
    || !isSafeReference(receipt.depositReference, attempt.key)) return false;
  if (receipt.paymentSource === 'PROVIDER') return receipt.instructions === null;
  const details = receipt.instructions as { currency?: unknown; method?: unknown; referenceNote?: unknown } | null;
  return receipt.paymentStatus === null && receipt.simulated === false && details?.currency === attempt.currency
    && details.referenceNote === receipt.depositReference
    && details.method === (attempt.currency === 'CAD' ? 'INTERAC' : 'BANK_TRANSFER');
}

/** Send the same reviewed terms and key through the current session. Never trust extra fields in storage. */
export async function submitSavedDeposit(attempt: CreateDepositAttempt, session?: AdminSession): Promise<CreatedDeposit> {
  if (!rehearsal && (!session || !canCreateDeposit(session))) throw new DepositApiError('Access denied.', 403);
  if (!(rehearsal ? validDepositPrice(attempt) : validSavedDeposit(attempt))) {
    throw new Error('Review the saved deposit price before continuing.');
  }
  const { currency, amount, confirmedPricing: price, paymentSource, externalBankReference } = attempt;
  const confirmedPricing = price && { currency, grossAmount: price.grossAmount, feeAmount: price.feeAmount, netAmount: price.netAmount };
  const headers = { 'Content-Type': 'application/json', 'Idempotency-Key': attempt.key };
  const init: RequestInit = rehearsal ? { headers: { ...headers, 'X-User-ID': attempt.userId } } : {
    mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(15000), headers: { ...headers, 'X-CSRF-TOKEN': session!.csrf },
  };
  const { body: value, correlationId } = await depositRequest('/api/v1/deposits', { ...init, method: 'POST',
    body: JSON.stringify({ currency, amount, confirmedPricing, paymentSource,
      ...(!rehearsal && { customerId: attempt.userId, externalBankReference }) }) });
  const result = value as (Partial<CreatedDeposit> & { instructions?: unknown }) | null;
  if (!result || (!rehearsal && !matchesReceipt(result, attempt)) || typeof result.depositId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result.depositId)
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
