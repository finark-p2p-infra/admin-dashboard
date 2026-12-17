import { apiRequest } from '../../../shared/http/apiErrors';
import { parseFinancialEvidence, parseLosslessJson } from '../../fees/api/feesApi';
import { sameStoredAmount, validIncludedAmounts } from '../../../shared/utils/matchAmount';

export const transferStatuses = ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'] as const;
type TransferStatus = typeof transferStatuses[number];

/** Accept only Transfer service statuses from URL filters and API responses. */
export function isTransferStatus(value: unknown): value is TransferStatus {
  return transferStatuses.some(status => status === value);
}

/** Operator-visible transfer details returned by the Transfer service. */
export interface AdminTransfer {
  pricing?: { transferType: string; currency: string; payoutMethod: string; grossAmount: string;
    feeAmount: string; payoutAmount: string } | null;
  transferId: string; userId: string; walletId: string; transferReference: string; status: TransferStatus;
  amount: string; fee: string; totalDebitAmount: string; currency: string; payoutMethod: string;
  providerReference: string | null; failureCode: string | null; failureReason: string | null;
  walletDebitReference: string | null; walletRefundReference: string | null; refunded: boolean;
  createdAt: string; updatedAt: string; transferType: string; payoutMode: string;
  retryEligible: boolean; retryUnavailableReason: string | null;
  refundEligible: boolean; refundUnavailableReason: string | null; refundPending: boolean;
}
export interface TransferPage { content: AdminTransfer[]; page: number; totalPages: number; totalElements: number; first: boolean; last: boolean }
export interface TransferFilters { userId?: string; status?: string; transferReference?: string; page: number }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const money = /^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
/** Check an untrusted JSON object before accessing its properties. */
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
/** Bind a priced payout and its refund to the recorded debit. Older transfers may use additive fees. */
function transfer(value: unknown): value is AdminTransfer {
  if (!object(value) || !isTransferStatus(value.status)) return false;
  return ['transferId', 'userId', 'walletId'].every(key => typeof value[key] === 'string' && uuid.test(value[key] as string))
    && ['transferReference', 'currency', 'payoutMethod', 'transferType', 'payoutMode'].every(key => typeof value[key] === 'string')
    && ['amount', 'fee', 'totalDebitAmount'].every(key => typeof value[key] === 'string' && money.test(value[key] as string))
    && !(value.refunded && value.refundPending)
    && (value.pricing == null ? validIncludedAmounts(value.totalDebitAmount, value.fee, value.amount)
      : (object(value.pricing) && value.pricing.transferType === value.transferType
      && value.pricing.currency === value.currency && value.pricing.payoutMethod === value.payoutMethod
      && sameStoredAmount(value.totalDebitAmount as string, value.pricing.grossAmount)
      && sameStoredAmount(value.amount as string, value.pricing.grossAmount)
      && sameStoredAmount(value.fee as string, value.pricing.feeAmount)
      && validIncludedAmounts(value.pricing.grossAmount, value.pricing.feeAmount, value.pricing.payoutAmount)
      && (value.transferType === 'SELF_WITHDRAWAL' || (value.transferType === 'THIRD_PARTY_TRANSFER' && sameStoredAmount('0', value.fee)))
      && (!value.refunded || (value.status === 'FAILED' && typeof value.walletDebitReference === 'string' && !!value.walletDebitReference.trim()
        && typeof value.walletRefundReference === 'string' && !!value.walletRefundReference.trim()
        && value.walletRefundReference !== value.walletDebitReference))))
    && ['providerReference', 'failureCode', 'failureReason', 'walletDebitReference', 'walletRefundReference', 'retryUnavailableReason', 'refundUnavailableReason']
      .every(key => value[key] === null || typeof value[key] === 'string')
    && ['refunded', 'refundPending', 'retryEligible', 'refundEligible'].every(key => typeof value[key] === 'boolean')
    && ['createdAt', 'updatedAt'].every(key => typeof value[key] === 'string' && Number.isFinite(Date.parse(value[key] as string)));
}
/** Load exact transfer values and retain the trace for incomplete receipts. */
function request(path: string) {
  return apiRequest(path, { service: 'Transfer', parse: parseFinancialEvidence, expectedStatus: 200 });
}
/** Reject unsupported filters before searching the paginated admin operations list. */
export async function searchTransfers(filters: TransferFilters): Promise<TransferPage> {
  if (filters.userId && !uuid.test(filters.userId)) throw new Error('Enter a valid user ID.');
  if (filters.status && !isTransferStatus(filters.status)) throw new Error('Invalid transfer status.');
  if (!Number.isSafeInteger(filters.page) || filters.page < 0) throw new Error('Invalid page.');
  const query = new URLSearchParams({ page: String(filters.page), size: '20' });
  for (const key of ['userId', 'status', 'transferReference'] as const) if (filters[key]) query.set(key, filters[key]!);
  const { body: result, correlationId } = await request(`/api/v1/admin/transfers?${query}`);
  if (!object(result) || !Array.isArray(result.content) || !result.content.every(transfer)
      || !['number', 'totalPages', 'totalElements'].every(key => typeof result[key] === 'string' && /^\d+$/.test(result[key] as string) && Number.isSafeInteger(Number(result[key])))
      || typeof result.first !== 'boolean' || typeof result.last !== 'boolean') throw new Error('Transfer service returned an invalid page. Reference ' + correlationId);
  return { content: result.content, page: Number(result.number), totalPages: Number(result.totalPages), totalElements: Number(result.totalElements), first: result.first, last: result.last };
}
/** Obtain current server-determined action eligibility for one transfer. */
export async function getTransfer(id: string): Promise<AdminTransfer> {
  if (!uuid.test(id)) throw new Error('Enter a valid transfer ID.');
  const { body: result, correlationId } = await request(`/api/v1/admin/transfers/${id}`);
  if (!transfer(result) || result.transferId !== id) throw new Error('Transfer service returned invalid transfer details. Reference ' + correlationId);
  return result;
}
/** Send one operator action; callers must refresh status before any repeat action. */
export async function actOnTransfer(id: string, action: 'retry' | 'refund', reason: string): Promise<void> {
  if (!uuid.test(id) || !reason.trim() || reason.length > 500) throw new Error('Enter a valid transfer ID and reason of up to 500 characters.');
  const uncertain = 'The outcome may be unknown. Refresh the transfer before taking further action.';
  const { body, correlationId } = await apiRequest(`/api/v1/admin/transfers/${id}/${action}`, {
    service: 'Transfer', parse: parseLosslessJson, expectedStatus: action === 'refund' ? 204 : 200, uncertain,
    init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: reason.trim() }) },
  });
  if (action === 'retry' && (!object(body) || body.transferId !== id || !isTransferStatus(body.status))) {
    throw new Error(uncertain + ' Reference ' + correlationId);
  }
}
