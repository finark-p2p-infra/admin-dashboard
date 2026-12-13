import { parseLosslessJson } from '../../fees/api/feesApi';

export const transferStatuses = ['PENDING', 'PROCESSING', 'COMPLETED', 'FAILED'] as const;
type TransferStatus = typeof transferStatuses[number];

/** Accept only Transfer service statuses from URL filters and API responses. */
export function isTransferStatus(value: unknown): value is TransferStatus {
  return transferStatuses.some(status => status === value);
}

/** Operator-visible transfer details returned by the Transfer service. */
export interface AdminTransfer {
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
/** Validate the current status, returned strings, nullable descriptions and exact monetary fields. */
function transfer(value: unknown): value is AdminTransfer {
  if (!object(value) || !isTransferStatus(value.status)) return false;
  return ['transferId', 'userId', 'walletId'].every(key => typeof value[key] === 'string' && uuid.test(value[key] as string))
    && ['transferReference', 'currency', 'payoutMethod', 'transferType', 'payoutMode'].every(key => typeof value[key] === 'string')
    && ['amount', 'fee', 'totalDebitAmount'].every(key => typeof value[key] === 'string' && money.test(value[key] as string))
    && ['providerReference', 'failureCode', 'failureReason', 'walletDebitReference', 'walletRefundReference', 'retryUnavailableReason', 'refundUnavailableReason']
      .every(key => value[key] === null || typeof value[key] === 'string')
    && ['refunded', 'refundPending', 'retryEligible', 'refundEligible'].every(key => typeof value[key] === 'boolean')
    && ['createdAt', 'updatedAt'].every(key => typeof value[key] === 'string' && Number.isFinite(Date.parse(value[key] as string)));
}
/** Read service JSON without rounding values; uncertain write outcomes require a fresh lookup. */
async function request(path: string, method = 'GET', reason?: string): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(path, method === 'GET' ? undefined : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) });
  } catch { throw new Error(method === 'POST' ? 'The action outcome is unknown. Refresh the transfer before taking further action.' : 'Unable to reach the Transfer service.'); }
  if (response.status === 204) return null;
  let result: unknown;
  try { result = parseLosslessJson(await response.text()); }
  catch { throw new Error(method === 'POST' ? 'The action outcome is unknown. Refresh the transfer before taking further action.' : `Transfer service returned an unreadable response (${response.status}).`); }
  if (!response.ok) {
    const description = object(result) && typeof result.message === 'string' ? result.message : `Transfer service request failed (${response.status}).`;
    if (method === 'POST' && (response.status >= 500 || response.status === 408 || response.status === 429)) throw new Error(`${description} The outcome may be unknown. Refresh the transfer before taking further action.`);
    throw new Error(description);
  }
  return result;
}
/** Reject unsupported filters before searching the paginated admin operations list. */
export async function searchTransfers(filters: TransferFilters): Promise<TransferPage> {
  if (filters.userId && !uuid.test(filters.userId)) throw new Error('Enter a valid user ID.');
  if (filters.status && !isTransferStatus(filters.status)) throw new Error('Invalid transfer status.');
  if (!Number.isSafeInteger(filters.page) || filters.page < 0) throw new Error('Invalid page.');
  const query = new URLSearchParams({ page: String(filters.page), size: '20' });
  for (const key of ['userId', 'status', 'transferReference'] as const) if (filters[key]) query.set(key, filters[key]!);
  const result = await request(`/api/v1/admin/transfers?${query}`);
  if (!object(result) || !Array.isArray(result.content) || !result.content.every(transfer)
      || !['number', 'totalPages', 'totalElements'].every(key => typeof result[key] === 'string' && /^\d+$/.test(result[key] as string) && Number.isSafeInteger(Number(result[key])))
      || typeof result.first !== 'boolean' || typeof result.last !== 'boolean') throw new Error('Transfer service returned an invalid page.');
  return { content: result.content, page: Number(result.number), totalPages: Number(result.totalPages), totalElements: Number(result.totalElements), first: result.first, last: result.last };
}
/** Obtain current server-determined action eligibility for one transfer. */
export async function getTransfer(id: string): Promise<AdminTransfer> {
  if (!uuid.test(id)) throw new Error('Enter a valid transfer ID.');
  const result = await request(`/api/v1/admin/transfers/${id}`);
  if (!transfer(result) || result.transferId !== id) throw new Error('Transfer service returned invalid transfer details.');
  return result;
}
/** Send one operator action; callers must refresh status before any repeat action. */
export async function actOnTransfer(id: string, action: 'retry' | 'refund', reason: string): Promise<void> {
  if (!uuid.test(id) || !reason.trim() || reason.length > 500) throw new Error('Enter a valid transfer ID and reason of up to 500 characters.');
  await request(`/api/v1/admin/transfers/${id}/${action}`, 'POST', reason.trim());
}
