import { parseLosslessJson } from '../../fees/api/feesApi';

export interface Transaction {
  transactionId: string; transactionRef: string; matchId: string; status: string;
  creatorDebitAmount: string; matcherDebitAmount: string; exchangeRate: string;
  feeAmount: string | null; feeCurrency: string | null; feeConfigVersion: string | null;
  createdAt: string; completedAt: string | null;
}
export interface TransactionHistory {
  historyId: string; transactionId: string; previousStatus: string | null; newStatus: string;
  reason: string | null; createdAt: string;
}
export interface TransactionPage { content: Transaction[]; page: number; totalPages: number; totalElements: number; first: boolean; last: boolean }
export interface TransactionFilters { userId?: string; status?: string; fromDate?: string; toDate?: string; page: number }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const amount = /^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
/** Test an untrusted value before inspecting its fields. */
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
/** Check numeric amounts without converting their precision-sensitive decimal representation. */
function decimal(value: unknown): value is string { return typeof value === 'string' && amount.test(value); }
/** Validate ISO timestamps before displaying or accepting them. */
function timestamp(value: unknown): value is string { return typeof value === 'string' && Number.isFinite(Date.parse(value)); }
/** Read JSON losslessly and surface service failures to the operator. */
async function request(path: string): Promise<unknown> {
  const response = await fetch(path);
  let body: unknown;
  try { body = parseLosslessJson(await response.text()); } catch { throw new Error(`Settlement service returned an unreadable response (${response.status}).`); }
  if (!response.ok) throw new Error(object(body) && typeof body.message === 'string' ? body.message : `Settlement service request failed (${response.status}).`);
  return body;
}
/** Search the Settlement admin API with supported filters and server-side pagination. */
export async function searchTransactions(filters: TransactionFilters): Promise<TransactionPage> {
  if (filters.userId && !uuid.test(filters.userId)) throw new Error('Enter a valid user ID.');
  if (!Number.isSafeInteger(filters.page) || filters.page < 0) throw new Error('Invalid page.');
  const query = new URLSearchParams({ page: String(filters.page), size: '20', sort: 'createdAt,desc' });
  for (const key of ['userId', 'status', 'fromDate', 'toDate'] as const) if (filters[key]) query.set(key, filters[key]!);
  const value = await request(`/internal/admin/transactions?${query}`);
  if (!object(value) || !Array.isArray(value.content) || !value.content.every(validTransaction)
      || !['page', 'totalPages', 'totalElements'].every((key) => typeof value[key] === 'string' && /^\d+$/.test(value[key] as string) && Number.isSafeInteger(Number(value[key])))
      || typeof value.first !== 'boolean' || typeof value.last !== 'boolean') throw new Error('Settlement service returned an invalid transaction page.');
  return { content: value.content as Transaction[], page: Number(value.page), totalPages: Number(value.totalPages), totalElements: Number(value.totalElements), first: value.first, last: value.last };
}
/** Check a transaction contains the identifiers and financial fields needed by the page. */
function validTransaction(value: unknown): boolean {
  return object(value) && typeof value.transactionId === 'string' && uuid.test(value.transactionId)
    && typeof value.matchId === 'string' && uuid.test(value.matchId) && typeof value.transactionRef === 'string' && typeof value.status === 'string'
    && decimal(value.creatorDebitAmount) && decimal(value.matcherDebitAmount) && decimal(value.exchangeRate)
    && (value.feeAmount === null || decimal(value.feeAmount)) && (value.feeCurrency === null || typeof value.feeCurrency === 'string')
    && (value.feeConfigVersion === null || typeof value.feeConfigVersion === 'string') && timestamp(value.createdAt)
    && (value.completedAt === null || timestamp(value.completedAt));
}
/** Retrieve ordered history entries for one exact transaction. */
export async function transactionHistory(id: string): Promise<TransactionHistory[]> {
  if (!uuid.test(id)) throw new Error('Invalid transaction ID.');
  const value = await request(`/internal/admin/transactions/${id}/history`);
  if (!Array.isArray(value) || !value.every((row) => object(row) && typeof row.historyId === 'string' && uuid.test(row.historyId)
    && row.transactionId === id && (row.previousStatus === null || typeof row.previousStatus === 'string')
    && typeof row.newStatus === 'string' && (row.reason === null || typeof row.reason === 'string') && timestamp(row.createdAt)))
    throw new Error('Settlement service returned invalid transaction history.');
  return value as TransactionHistory[];
}
