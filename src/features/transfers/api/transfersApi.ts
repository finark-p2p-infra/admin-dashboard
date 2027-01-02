import { adminGet, apiRequest, isSafeReference } from '../../../shared/http/apiErrors';
import { parseFinancialEvidence } from '../../fees/api/feesApi';
import { sameStoredAmount, validIncludedAmounts } from '../../../shared/utils/matchAmount';

export const transferGrants = { records: 'transfer.records.read', history: 'transfer.payout-history.read' } as const;
export const payoutMethods = ['INTERAC', 'LOCAL_BANK_TRANSFER'] as const;
export const transferStatuses = ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'] as const;
type TransferStatus = typeof transferStatuses[number];

/** Accept only Transfer service statuses from URL filters and API responses. */
export function isTransferStatus(value: unknown): value is TransferStatus {
  return transferStatuses.some(status => status === value);
}

/** Transfer distinguishes the original provider outcome from the debit and any refund. */
export interface AdminPayout {
  attemptId: string | null; provider: string | null;
  status: 'NOT_ATTEMPTED' | 'PENDING' | 'UNKNOWN' | 'SUCCESS' | 'REJECTED';
  reviewRequired: boolean; canCheckStatus: boolean; payoutAmount: string;
  feeLedgerEntryId: string | null; feeReversalEntryId: string | null;
}

/** Each delivery has its own event ID even if the provider notification is repeated. */
export interface PayoutEvent {
  eventId: string; transferId: string; attemptId: string | null;
  providerReference: string | null; providerEventId: string | null; type: string;
  status: string | null; code: string | null; message: string; source: string;
  providerEventAt: string | null; recordedAt: string; decision: string; correlationId: string;
}

/** Operator-visible transfer details returned by the Transfer service. */
export interface AdminTransfer {
  payout?: AdminPayout | null; maskedRecipient?: string | null;
  pricing?: { transferType: string; currency: string; payoutMethod: string; grossAmount: string;
    feeAmount: string; payoutAmount: string } | null;
  transferId: string; userId: string; walletId: string; transferReference: string; status: TransferStatus;
  amount: string; fee: string; totalDebitAmount: string; currency: string; payoutMethod: string;
  providerReference: string | null; failureCode: string | null; failureReason: string | null;
  walletDebitReference: string | null; walletRefundReference: string | null; refunded: boolean;
  createdAt: string; updatedAt: string; transferType: string; payoutMode: string;
  refundEligible: boolean; refundUnavailableReason: string | null; refundPending: boolean;
}
export interface TransferPage { content: AdminTransfer[]; page: number; totalPages: number; totalElements: number; first: boolean; last: boolean }
export interface TransferFilters {
  userId?: string; status?: string; transferReference?: string; currency?: string; payoutMethod?: string; page: number;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Only canonical lower-case IDs can be used as a Gateway path segment. */
function validTransferId(value: unknown): value is string {
  return typeof value === 'string' && uuid.test(value) && value === value.toLowerCase();
}
const money = /^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
/** Check an untrusted JSON object before accessing its properties. */
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }

/** Only display bounded, single-line evidence from Transfer. */
function text(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 512 && Boolean(value.trim()) && !/\p{Cc}/u.test(value);
}

/** Validate optional Wallet and attempt references without coercing other types. */
function nullableId(value: unknown): boolean {
  return value === null || (typeof value === 'string' && uuid.test(value));
}

/** Keep historical views readable while rejecting inconsistent payout amounts and unsafe action combinations. */
function validPayout(row: Record<string, unknown>): boolean {
  const payout = row.payout;
  if (row.maskedRecipient != null && (!text(row.maskedRecipient) || !/^.\*{3}$/u.test(row.maskedRecipient))) return false;
  if (payout == null) return true;
  const net = object(row.pricing) ? row.pricing.payoutAmount : row.amount;
  if (!object(payout) || typeof net !== 'string' || !sameStoredAmount(net, payout.payoutAmount)
      || !nullableId(payout.attemptId) || !nullableId(payout.feeLedgerEntryId) || !nullableId(payout.feeReversalEntryId)
      || typeof payout.canCheckStatus !== 'boolean' || typeof payout.reviewRequired !== 'boolean'
      || !(payout.provider === null || text(payout.provider)) || !(row.providerReference === null || text(row.providerReference))) return false;
  if (row.refundEligible && (payout.reviewRequired || payout.status !== 'REJECTED'
      || row.status !== 'FAILED' || row.refunded || !text(row.walletDebitReference))) return false;
  if (payout.status === 'NOT_ATTEMPTED') return payout.attemptId === null && !payout.canCheckStatus;
  if (payout.attemptId === null || !payout.provider) return false;
  if (payout.status === 'SUCCESS') return !payout.canCheckStatus && row.status === 'COMPLETED' && !!row.providerReference;
  if (payout.status === 'REJECTED') return !payout.canCheckStatus && row.status === 'FAILED';
  return (payout.status === 'PENDING' || payout.status === 'UNKNOWN')
    && (!payout.canCheckStatus || (!payout.reviewRequired && row.status === 'PROCESSING'
      && text(row.walletDebitReference) && !row.refunded && !row.refundPending));
}
/** Check the recorded debit, payout and refund state, including transfers with additive fees. */
function transfer(value: unknown): value is AdminTransfer {
  if (!object(value) || !isTransferStatus(value.status)) return false;
  return validTransferId(value.transferId)
    && ['userId', 'walletId'].every(key => typeof value[key] === 'string' && uuid.test(value[key] as string))
    && text(value.transferReference) && text(value.payoutMode) && text(value.currency) && /^[A-Z]{3}$/.test(value.currency)
    && payoutMethods.some(method => value.payoutMethod === method)
    && (value.transferType === 'SELF_WITHDRAWAL' || value.transferType === 'THIRD_PARTY_TRANSFER')
    && ['amount', 'fee', 'totalDebitAmount'].every(key => typeof value[key] === 'string' && money.test(value[key] as string))
    && !(value.refunded && value.refundPending)
    && (value.pricing == null ? validIncludedAmounts(value.totalDebitAmount, value.fee, value.amount)
      : (object(value.pricing) && value.pricing.transferType === value.transferType
      && value.pricing.currency === value.currency && value.pricing.payoutMethod === value.payoutMethod
      && sameStoredAmount(value.totalDebitAmount as string, value.pricing.grossAmount)
      && sameStoredAmount(value.amount as string, value.pricing.grossAmount)
      && sameStoredAmount(value.fee as string, value.pricing.feeAmount)
      && validIncludedAmounts(value.pricing.grossAmount, value.pricing.feeAmount, value.pricing.payoutAmount)
      && (!value.refunded || (value.status === 'FAILED' && typeof value.walletDebitReference === 'string' && !!value.walletDebitReference.trim()
        && typeof value.walletRefundReference === 'string' && !!value.walletRefundReference.trim()
        && value.walletRefundReference !== value.walletDebitReference))))
    && ['providerReference', 'failureCode', 'failureReason', 'walletDebitReference', 'walletRefundReference', 'refundUnavailableReason']
      .every(key => value[key] === null || text(value[key]))
    && ['refunded', 'refundPending', 'refundEligible'].every(key => typeof value[key] === 'boolean')
    && ['createdAt', 'updatedAt'].every(key => typeof value[key] === 'string' && Number.isFinite(Date.parse(value[key] as string)))
    && validPayout(value);
}
/** Read stored evidence through the browser session and discard cancelled responses before display. */
function request(path: string, signal?: AbortSignal) {
  return adminGet(path, { service: 'Transfer', parse: parseFinancialEvidence }, signal);
}
/** Fetch one filtered Spring page. Reject inconsistent counts, duplicate IDs and responses for another page. */
export async function searchTransfers(filters: TransferFilters, signal?: AbortSignal): Promise<TransferPage> {
  if (filters.userId && !uuid.test(filters.userId)) throw new Error('Enter a valid user ID.');
  if (filters.status && !isTransferStatus(filters.status)) throw new Error('Invalid transfer status.');
  if (filters.currency && !/^[A-Z]{3}$/.test(filters.currency)) throw new Error('Invalid currency.');
  if (filters.payoutMethod && !payoutMethods.some(method => method === filters.payoutMethod)) throw new Error('Invalid payout method.');
  if (!Number.isInteger(filters.page) || filters.page < 0 || filters.page > 2147483647) throw new Error('Invalid page.');
  const query = new URLSearchParams({ page: String(filters.page), size: '20' });
  for (const key of ['userId', 'status', 'currency', 'payoutMethod', 'transferReference'] as const) {
    const value = filters[key]?.trim();
    if (value) query.set(key, value);
  }
  const { body, correlationId } = await request(`/api/v1/admin/transfers?${query}`, signal);
  const invalid = new Error('Transfer service returned an invalid page. Reference ' + correlationId);
  if (!object(body) || !Array.isArray(body.content) || !body.content.every(transfer)
      || new Set(body.content.map(row => row.transferId)).size !== body.content.length
      || body.content.some(row => (filters.status && row.status !== filters.status)
        || (filters.userId && row.userId !== filters.userId.toLowerCase())
        || (filters.currency && row.currency !== filters.currency)
        || (filters.payoutMethod && row.payoutMethod !== filters.payoutMethod))) throw invalid;
  // The financial parser keeps JSON numbers as strings, including pagination fields.
  const page = filters.page;
  const totalElements = Number(body.totalElements);
  const totalPages = Math.ceil(totalElements / 20);
  if (body.number !== String(page) || body.size !== '20' || body.totalPages !== String(totalPages)
      || !Number.isSafeInteger(totalElements) || totalElements < 0 || body.totalElements !== String(totalElements)
      || body.content.length !== Math.max(0, Math.min(20, totalElements - page * 20))
      || body.first !== (page === 0) || body.last !== (page + 1 >= totalPages)) throw invalid;
  return { content: body.content, page, totalPages, totalElements, first: body.first, last: body.last };
}
/** Load only the selected transfer and abort when the selection or session changes. */
export async function getTransfer(id: string, signal?: AbortSignal): Promise<AdminTransfer> {
  if (!validTransferId(id)) throw new Error('Enter a valid transfer ID.');
  const { body: result, correlationId } = await request(`/api/v1/admin/transfers/${id}`, signal);
  if (!transfer(result) || result.transferId !== id) throw new Error('Transfer service returned invalid transfer details. Reference ' + correlationId);
  return result;
}

/** Explicitly ask Transfer to check its original operation once. Refuse a response for different terms. */
export async function checkPayout(original: AdminTransfer): Promise<AdminTransfer> {
  if (!transfer(original) || !original.payout?.canCheckStatus) throw new Error('Refresh the transfer before checking payout status.');
  const { body, correlationId } = await apiRequest(`/api/v1/admin/transfers/${original.transferId}/payout/check`, {
    service: 'Transfer', expectedStatus: 200, parse: parseFinancialEvidence, init: { method: 'POST' },
    uncertain: 'Refresh the transfer and review payout history to confirm the result.',
  });
  if (!transfer(body) || !body.payout || body.transferId !== original.transferId || body.userId !== original.userId
      || body.transferReference !== original.transferReference || body.walletId !== original.walletId
      || body.currency !== original.currency || body.payoutMethod !== original.payoutMethod || body.transferType !== original.transferType
      || body.walletDebitReference !== original.walletDebitReference || !sameStoredAmount(original.totalDebitAmount, body.totalDebitAmount)
      || !sameStoredAmount(original.fee, body.fee) || !sameStoredAmount(original.payout.payoutAmount, body.payout.payoutAmount)
      || body.payout.attemptId !== original.payout.attemptId || body.payout.provider !== original.payout.provider
      || (original.providerReference && body.providerReference !== original.providerReference)) {
    throw new Error('Refresh the transfer to confirm the payout result. Reference ' + correlationId);
  }
  return body;
}

/** Validate timeline ownership. Debit events can predate the first attempt. */
function validEvent(event: unknown, transferId: string): event is PayoutEvent {
  return object(event) && event.transferId === transferId && typeof event.eventId === 'string' && uuid.test(event.eventId)
    && nullableId(event.attemptId) && isSafeReference(event.correlationId)
    && ['source', 'type', 'message', 'decision'].every(key => text(event[key]))
    && ['providerEventId', 'providerReference', 'status', 'code'].every(key => event[key] === null || text(event[key]))
    && (event.providerEventAt === null || (text(event.providerEventAt) && Number.isFinite(Date.parse(event.providerEventAt))))
    && text(event.recordedAt) && Number.isFinite(Date.parse(event.recordedAt));
}

/** Preserve receipt order and duplicate provider deliveries. Cancel when the history closes. */
export async function getPayoutHistory(id: string, signal?: AbortSignal): Promise<PayoutEvent[]> {
  if (!validTransferId(id)) throw new Error('Enter a valid transfer ID.');
  const { body, correlationId } = await request(`/api/v1/admin/transfers/${id}/payout/history`, signal);
  if (!Array.isArray(body) || !body.every(event => validEvent(event, id))
      || new Set(body.map(event => event.eventId)).size !== body.length) {
    throw new Error('Unable to read payout history. Reference ' + correlationId);
  }
  return body;
}
/**
 * Start or resume the same refund. Refresh transfer details after an uncertain response.
 * @param id Transfer whose original Wallet debit is being refunded.
 * @param reason Operator's explanation for requesting the refund.
 * @throws If validation fails or Transfer does not confirm the request with HTTP 204.
 */
export async function refundTransfer(id: string, reason: string): Promise<void> {
  if (!uuid.test(id) || !reason.trim() || reason.length > 500) throw new Error('Enter a valid transfer ID and reason of up to 500 characters.');
  await apiRequest(`/api/v1/admin/transfers/${id}/refund`, {
    service: 'Transfer', expectedStatus: 204,
    uncertain: 'The refund outcome may be unknown. Refresh the transfer before taking further action.',
    init: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: reason.trim() }) },
  });
}
