import { apiRequest, DashboardApiError } from '../../../shared/http/apiErrors';
import { matchAmountUnits, sameStoredAmount, validIncludedAmounts } from '../../../shared/utils/matchAmount';
import { parseFinancialEvidence } from '../../fees/api/feesApi';
import { isTransferStatus, type AdminTransfer } from './transfersApi';

type Price = NonNullable<AdminTransfer['pricing']>;
export type PayoutType = 'SELF_WITHDRAWAL' | 'THIRD_PARTY_TRANSFER';
interface Draft { transferType?: PayoutType; userId: string; walletId: string; currency: string; amount: string; decline: boolean }
export interface Payout extends Draft { key: string; pricing: Price }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Only a confirmed price refusal can retire an uncertain payout. Other validation failures apply to the first try alone. */
export function canRestartPayout(error: unknown, hadEarlierAttempt: boolean): error is DashboardApiError {
  return error instanceof DashboardApiError && !error.ambiguous
    && ((error.status === 409 && error.confirmedRefusal)
      || (!hadEarlierAttempt && [400, 401, 403, 422].includes(error.status ?? 0)));
}

/** Preserve withdrawal instructions saved before third-party payouts were available. */
function operation(draft: Draft) {
  return draft.transferType === undefined ? 'SELF_WITHDRAWAL' : draft.transferType;
}

/** Only the simulated CAD and NGN routes have synthetic recipients in the dashboard. */
function method(currency: string) {
  return currency === 'CAD' ? 'INTERAC' : currency === 'NGN' ? 'LOCAL_BANK_TRANSFER' : null;
}

/** Require consistent service evidence for all amounts before enabling confirmation or replay. */
function validPrice(draft: Draft, price?: Price | null): price is Price {
  return !!price && price.currency === draft.currency && price.transferType === operation(draft)
    && (price.transferType === 'SELF_WITHDRAWAL' || price.transferType === 'THIRD_PARTY_TRANSFER')
    && price.payoutMethod === method(draft.currency) && sameStoredAmount(draft.amount, price.grossAmount)
    && validIncludedAmounts(price.grossAmount, price.feeAmount, price.payoutAmount);
}

/** Restore only complete customer instructions, independent of current pricing or activation. */
export function validPayout(value: Payout): boolean {
  return !!value && [value.userId, value.walletId, value.key].every(id => typeof id === 'string' && uuid.test(id))
    && typeof value.decline === 'boolean' && !!method(value.currency) && matchAmountUnits(value.amount, 4) !== null
    && validPrice(value, value.pricing);
}

/** Check the priced split against both the original instruction and the top-level Transfer receipt. */
function readPrice(draft: Draft, body: unknown, trace: string): Price {
  const result = body as Partial<AdminTransfer> | null;
  const price = result?.pricing;
  if (!result || !validPrice(draft, price) || result.currency !== draft.currency
    || !sameStoredAmount(draft.amount, result.amount) || !sameStoredAmount(draft.amount, result.totalDebitAmount)
    || !sameStoredAmount(price.feeAmount, result.fee)) {
    throw new Error('Payout amounts could not be verified. Reference ' + trace);
  }
  const { currency, payoutMethod, grossAmount, feeAmount, payoutAmount } = price;
  return { transferType: price.transferType, currency, payoutMethod, grossAmount, feeAmount, payoutAmount };
}

/** Ask Transfer to price the exact gross debit. This request never creates a transfer. */
export async function previewPayout(draft: Draft, scale: number | undefined): Promise<Payout> {
  const { currency, amount, userId, walletId } = draft;
  const transferType = operation(draft);
  if ((transferType !== 'SELF_WITHDRAWAL' && transferType !== 'THIRD_PARTY_TRANSFER')
    || !uuid.test(userId) || !uuid.test(walletId) || !method(currency) || matchAmountUnits(amount, scale) === null) {
    throw new Error('Choose an active wallet and enter a valid payout amount.');
  }
  const { body, correlationId } = await apiRequest('/api/v1/transfers/fee-preview', {
    service: 'Transfer', parse: parseFinancialEvidence, expectedStatus: 200, uncertain: '',
    init: { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
      body: JSON.stringify({ currency, amount, transferType, payoutMethod: method(currency) }) },
  });
  return { ...draft, pricing: readPrice(draft, body, correlationId), key: crypto.randomUUID() };
}

/** Submit or replay one explicitly confirmed withdrawal or transfer with a fixed synthetic payout destination. */
export async function submitPayout(order: Payout) {
  if (!validPayout(order)) throw new Error('Payout details are incomplete.');
  const { currency, amount, walletId, pricing, userId, key, decline } = order;
  const transferType = operation(order);
  const sending = transferType === 'THIRD_PARTY_TRANSFER';
  const destination = sending ? 'Test Recipient' : 'Test Self';
  const recipientName = decline ? 'Test Decline' : destination;
  const recipient = { currency, payoutMethod: pricing.payoutMethod, recipientName,
    ...(currency === 'CAD' ? { email: sending ? 'recipient@example.com' : 'self@example.com' }
      : { bankName: 'Test Bank', accountNumber: sending ? '1234567891' : '1234567890', accountName: destination }) };
  const { body, correlationId } = await apiRequest('/api/v1/transfers', {
    service: 'Transfer', parse: parseFinancialEvidence, expectedStatus: 201, uncertain: '',
    init: { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-Id': userId, 'Idempotency-Key': key },
      body: JSON.stringify({ currency, amount, transferType, walletId, recipient, confirmedPricing: pricing }) },
    confirmsRefusal: (reply, status) => status === 409 && reply.status === 409 && reply.type === 'about:blank'
      && !('code' in reply || 'errorCode' in reply || 'message' in reply)
      && (!('instance' in reply) || reply.instance === '/api/v1/transfers')
      && reply.detail === (sending ? 'Transfer amounts have changed. Preview and confirm the transfer again.'
        : 'Withdrawal amounts have changed. Preview and confirm the withdrawal again.'),
  });
  const split = readPrice(order, body, correlationId);
  const result = body as Partial<AdminTransfer>;
  if (!sameStoredAmount(pricing.feeAmount, split.feeAmount) || !sameStoredAmount(pricing.payoutAmount, split.payoutAmount)
    || result.payoutMethod !== pricing.payoutMethod || !isTransferStatus(result.status)
    || typeof result.transferId !== 'string' || !uuid.test(result.transferId)
    || typeof result.transferReference !== 'string' || !result.transferReference || result.transferReference === key) {
    throw new Error('Payout confirmation is incomplete. Reference ' + correlationId);
  }
  return { id: result.transferId, status: result.status, reference: result.transferReference };
}
