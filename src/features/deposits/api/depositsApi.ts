import { parseLosslessJson } from '../../fees/api/feesApi';

export interface Deposit {
  depositId: string; userId: string; depositReference: string; externalBankReference: string | null;
  proofFileUrl: string | null; currency: string; amount: string; status: string; createdAt: string;
}
export interface DepositPage { content: Deposit[]; page: number; size: number; totalElements: number }
export interface DepositAttempt { depositId: string; action: 'approve' | 'reject'; key: string; body: { confirmedAmount?: string; adminNote?: string; rejectionReason?: string } }
export type DepositCommand = DepositAttempt | { depositId: string; action: 'check-credit' };
export type DepositAction = DepositCommand['action'];
export type DepositOutcome = 'CREDIT_PENDING' | 'COMPLETED' | 'FAILED_REQUIRES_REVIEW' | 'REJECTED';
/** Carries a definitive HTTP response status for safe recovery decisions. */
export class DepositApiError extends Error {
  /** Store the failure status returned by the Deposit service. */
  constructor(message: string, public status: number) { super(message); }
}
/** Distinguish a first-request validation rejection from a potentially committed write. */
export function isDefinitiveFirstRejection(error: unknown, hadEarlierAttempt: boolean): boolean {
  if (hadEarlierAttempt || !(error instanceof DepositApiError)) return false;
  const amountMismatch = error.status === 409 && error.message === 'Confirmed amount does not match deposit amount';
  return error.status >= 400 && error.status < 500 && (![408, 409, 429].includes(error.status) || amountMismatch);
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const decimal = /^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
/** Check an untrusted JSON value before accessing its properties. */
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
/** Preserve response decimal precision and surface API errors; writes may have committed on failure. */
async function request(path: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(path, init);
  let value: unknown;
  try { value = parseLosslessJson(await response.text()); } catch { throw new Error(`Deposit service returned an unreadable response (${response.status}).`); }
  if (!response.ok) throw new DepositApiError(object(value) && typeof value.message === 'string' ? value.message : `Deposit service request failed (${response.status}).`, response.status);
  return value;
}
/** Validate a deposit record without rounding its monetary amount. */
function validDeposit(value: unknown): value is Deposit {
  return object(value) && typeof value.depositId === 'string' && uuid.test(value.depositId)
    && typeof value.userId === 'string' && uuid.test(value.userId) && typeof value.depositReference === 'string'
    && (value.externalBankReference === null || typeof value.externalBankReference === 'string')
    && (value.proofFileUrl === null || typeof value.proofFileUrl === 'string')
    && typeof value.currency === 'string' && typeof value.amount === 'string' && decimal.test(value.amount)
    && typeof value.status === 'string' && typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt));
}
/** List a single deposit status with bounded server pagination. */
export async function listDeposits(status: string, page: number): Promise<DepositPage> {
  if (!Number.isSafeInteger(page) || page < 0) throw new Error('Invalid page.');
  const params = new URLSearchParams({ status, page: String(page), size: '20' });
  const value = await request(`/api/v1/admin/deposits?${params}`);
  if (!object(value) || !Array.isArray(value.content) || !value.content.every(validDeposit)) throw new Error('Deposit service returned an invalid list.');
  const numbers = ['page', 'size', 'totalElements'].map(k => Number(value[k]));
  if (!numbers.every(n => Number.isSafeInteger(n) && n >= 0) || numbers[1] < 1) throw new Error('Deposit service returned invalid pagination.');
  return { content: value.content as Deposit[], page: numbers[0], size: numbers[1], totalElements: numbers[2] };
}
/** Retrieve the current state even when a deposit leaves its previous queue. */
export async function getDeposit(id: string): Promise<Deposit> {
  if (!uuid.test(id)) throw new Error('Enter a valid deposit ID.');
  const value = await request(`/api/v1/admin/deposits/${id}`);
  if (!validDeposit(value) || value.depositId !== id) throw new Error('Deposit service returned invalid deposit details.');
  return value;
}
/** Send a review decision or evidence check and accept only the requested deposit's expected outcomes. */
export async function actOnDeposit(command: DepositCommand): Promise<DepositOutcome> {
  if (!uuid.test(command.depositId)) throw new Error('Invalid deposit ID.');
  const path = `/api/v1/admin/deposits/${command.depositId}`;
  let value: unknown;
  if (command.action === 'check-credit') {
    // This legacy route now reconciles Wallet evidence without issuing another credit.
    value = await request(`${path}/wallet-credit/retry`, { method: 'POST' });
  } else {
    if (!command.key || !['approve', 'reject'].includes(command.action)) throw new Error('Invalid deposit action.');
    value = await request(`${path}/${command.action}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': command.key }, body: JSON.stringify(command.body),
    });
  }
  if (object(value) && value.depositId === command.depositId) {
    const { status } = value;
    if (command.action === 'reject') {
      if (status === 'REJECTED') return status;
    } else if (status === 'CREDIT_PENDING' || status === 'COMPLETED' || status === 'FAILED_REQUIRES_REVIEW') return status;
  }
  throw new Error('Deposit service returned an invalid action result.');
}
