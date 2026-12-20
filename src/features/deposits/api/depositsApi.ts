import { apiRequest, DashboardApiError } from '../../../shared/http/apiErrors';
import { parseFinancialEvidence, parseLosslessJson } from '../../fees/api/feesApi';
import { sameStoredAmount, validIncludedAmounts } from '../../../shared/utils/matchAmount';

interface RecoveryView {
  action: 'RECOVER' | 'RESUME' | 'WAIT' | 'NONE';
  reference: string | null;
  version: string;
}
export interface Deposit {
  pricing?: { currency: string; grossAmount: string; feeAmount: string; netAmount: string; posted: boolean } | null;
  recovery?: RecoveryView | null;
  depositId: string; userId: string; depositReference: string; externalBankReference: string | null;
  proofFileUrl: string | null; currency: string; amount: string; status: string; createdAt: string;
}
export interface DepositPage { content: Deposit[]; page: number; size: number; totalElements: number }
export interface DepositAttempt { depositId: string; action: 'approve' | 'reject'; key: string; body: { confirmedAmount?: string; adminNote?: string; rejectionReason?: string } }
export type DepositCommand = DepositAttempt | { depositId: string; action: 'check-credit' };
export type DepositAction = DepositCommand['action'];
export type DepositOutcome = 'CREDIT_PENDING' | 'COMPLETED' | 'FAILED_REQUIRES_REVIEW' | 'REJECTED';
/** Deposit refusals keep service decisions separate from display text. */
export class DepositApiError extends DashboardApiError {}
/** Distinguish a first-request validation rejection from a potentially committed write. */
export function isDefinitiveFirstRejection(error: unknown, hadEarlierAttempt: boolean): boolean {
  if (hadEarlierAttempt || !(error instanceof DepositApiError) || error.ambiguous || error.status === undefined) return false;
  const amountMismatch = error.status === 409 && error.confirmedRefusal;
  return error.status >= 400 && error.status < 500 && (![404, 408, 409, 429].includes(error.status) || amountMismatch);
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const decimal = /^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
/** Check an untrusted JSON value before accessing its properties. */
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
/** Share error classification between new deposits and review decisions. The pages supply retry guidance. */
export async function depositRequest(path: string, init?: RequestInit) {
  return apiRequest(path, { service: 'Deposit', init, parse: init ? parseLosslessJson : parseFinancialEvidence, error: DepositApiError, uncertain: '',
    expectedStatus: path === '/api/v1/deposits' ? 201 : 200,
    confirmsRefusal: (body, status) => status === 409 && !('detail' in body || 'errorCode' in body || 'code' in body)
      && ((path.endsWith('/approve') && body.message === 'Confirmed amount does not match deposit amount')
        || (path === '/api/v1/deposits' && body.status === 409 && body.path === path
          && body.message === 'Deposit amounts have changed. Preview and confirm the deposit again.')),
  });
}
/** Keep older deposits viewable, but accept a recovery only with its server-issued version and reference. */
function validRecovery(value: unknown): value is RecoveryView {
  return object(value) && typeof value.version === 'string' && /^\d{1,19}$/.test(value.version)
    && typeof value.action === 'string' && ['RECOVER', 'RESUME', 'WAIT', 'NONE'].includes(value.action)
    && ((value.reference === null && (value.action === 'RECOVER' || value.action === 'NONE'))
      || (typeof value.reference === 'string' && uuid.test(value.reference)));
}

/** Verify included pricing against the original deposit. Only a completed credit can confirm a posting. */
function validDeposit(value: unknown): value is Deposit {
  return object(value) && (value.recovery == null || validRecovery(value.recovery))
    && typeof value.depositId === 'string' && uuid.test(value.depositId)
    && typeof value.userId === 'string' && uuid.test(value.userId) && typeof value.depositReference === 'string'
    && (value.externalBankReference === null || typeof value.externalBankReference === 'string')
    && (value.proofFileUrl === null || typeof value.proofFileUrl === 'string')
    && typeof value.currency === 'string' && typeof value.amount === 'string' && decimal.test(value.amount)
    && (value.pricing == null || (object(value.pricing) && value.pricing.currency === value.currency
      && sameStoredAmount(value.amount, value.pricing.grossAmount)
      && validIncludedAmounts(value.pricing.grossAmount, value.pricing.feeAmount, value.pricing.netAmount)
      && value.pricing.posted === (value.status === 'COMPLETED')))
    && typeof value.status === 'string' && typeof value.createdAt === 'string' && Number.isFinite(Date.parse(value.createdAt));
}
/** List a single deposit status with bounded server pagination. */
export async function listDeposits(status: string, page: number): Promise<DepositPage> {
  if (!Number.isSafeInteger(page) || page < 0) throw new Error('Invalid page.');
  const params = new URLSearchParams({ status, page: String(page), size: '20' });
  const { body: value, correlationId } = await depositRequest(`/api/v1/admin/deposits?${params}`);
  if (!object(value) || !Array.isArray(value.content) || !value.content.every(validDeposit)) throw new Error('Deposit service returned an invalid list. Reference ' + correlationId);
  const numbers = ['page', 'size', 'totalElements'].map(k => Number(value[k]));
  if (!numbers.every(n => Number.isSafeInteger(n) && n >= 0) || numbers[1] < 1) throw new Error('Deposit service returned invalid pagination.');
  return { content: value.content as Deposit[], page: numbers[0], size: numbers[1], totalElements: numbers[2] };
}
/** Retrieve the current state even when a deposit leaves its previous queue. */
export async function getDeposit(id: string): Promise<Deposit> {
  if (!uuid.test(id)) throw new Error('Enter a valid deposit ID.');
  const { body: value, correlationId } = await depositRequest(`/api/v1/admin/deposits/${id}`);
  if (!validDeposit(value) || value.depositId !== id) throw new Error('Deposit service returned invalid deposit details. Reference ' + correlationId);
  return value;
}
/** Send a review decision or evidence check and accept only the requested deposit's expected outcomes. */
export async function actOnDeposit(command: DepositCommand): Promise<DepositOutcome> {
  if (!uuid.test(command.depositId)) throw new Error('Invalid deposit ID.');
  const path = `/api/v1/admin/deposits/${command.depositId}`;
  let result;
  if (command.action === 'check-credit') {
    // This legacy route now reconciles Wallet evidence without issuing another credit.
    result = await depositRequest(`${path}/wallet-credit/retry`, { method: 'POST' });
  } else {
    if (!command.key || !['approve', 'reject'].includes(command.action)) throw new Error('Invalid deposit action.');
    result = await depositRequest(`${path}/${command.action}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': command.key }, body: JSON.stringify(command.body),
    });
  }
  const value = result.body;
  if (object(value) && value.depositId === command.depositId) {
    const { status } = value;
    if (command.action === 'reject') {
      if (status === 'REJECTED') return status;
    } else if (status === 'CREDIT_PENDING' || status === 'COMPLETED' || status === 'FAILED_REQUIRES_REVIEW') return status;
  }
  throw new Error('Deposit service returned an invalid action result. Reference ' + result.correlationId);
}

const recoveryStatuses = {
  COMPLETED: 'COMPLETED', RECOVERY_PENDING: 'CREDIT_PENDING',
  CONFLICT: 'CREDIT_PENDING', REQUIRES_REVIEW: 'FAILED_REQUIRES_REVIEW',
} as const;
export type RecoveryOutcome = keyof typeof recoveryStatuses;

/** An original credit can arrive late after Wallet declined a manual recovery. Checking only reads the receipt. */
export function canCheckCredit(deposit: Deposit): boolean {
  return deposit.status === 'CREDIT_PENDING' || (deposit.status === 'FAILED_REQUIRES_REVIEW'
    && deposit.recovery?.action === 'RECOVER' && !!deposit.recovery.reference);
}

/** Disallow writes without current service eligibility, including interrupted or conflicting requests. */
export function canRecover(deposit: Deposit): boolean {
  const action = deposit.recovery?.action;
  return (action === 'RECOVER' && ['CREDIT_PENDING', 'FAILED_REQUIRES_REVIEW'].includes(deposit.status))
    || (action === 'RESUME' && deposit.status === 'CREDIT_PENDING');
}

/** Compare the trimmed private audit reason to the service's single-line input constraints. */
export function validRecoveryReason(reason: string): boolean {
  return !!reason.trim() && reason.trim().length <= 250 && !/\p{Cc}/u.test(reason.trim());
}

/** Confirm the displayed version once, retaining only safe trace references on any uncertain response. */
export async function recoverDeposit(deposit: Deposit, reason: string, confirmed: boolean) {
  const { recovery, depositId, userId, currency, amount } = deposit;
  if (!confirmed || !validRecoveryReason(reason) || !validDeposit(deposit) || !recovery || !canRecover(deposit)) {
    throw new Error('Review the current deposit and confirm payment before recovery.');
  }
  let reference: string = crypto.randomUUID();
  let response: Response;
  try {
    response = await fetch('/api/v1/admin/deposits/' + depositId + '/wallet-credit/recover', {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json', 'X-Correlation-ID': reference },
      body: JSON.stringify({ userId, currency, confirmedAmount: amount, version: recovery.version,
        recoveryId: recovery.reference, reason: reason.trim(), confirmation: 'PAYMENT_RECEIVED_AND_NOT_REVERSED' }),
    });
  } catch {
    throw new Error('Recovery could not be confirmed. Refresh the deposit and check credit status. Reference ' + reference);
  }
  const serverId = response.headers.get('X-Correlation-ID');
  if (serverId && uuid.test(serverId)) reference = serverId;
  if ([400, 403, 409].includes(response.status)) {
    const message = response.status === 403 ? 'Administrator permission is required.'
      : response.status === 409 ? 'Recovery is unavailable or the deposit changed. Refresh the record.'
      : 'Review the deposit and confirmation details.';
    throw new Error(message + ' Reference ' + reference);
  }
  const value: unknown = await response.json().catch(() => null);
  if (response.status === 200 && object(value) && value.depositId === depositId
      && typeof value.recoveryId === 'string' && uuid.test(value.recoveryId)
      && (recovery.reference === null || recovery.reference === value.recoveryId)
      && typeof value.correlationId === 'string' && uuid.test(value.correlationId)
      && typeof value.outcome === 'string' && Object.hasOwn(recoveryStatuses, value.outcome)) {
    const outcome = value.outcome as RecoveryOutcome;
    const receipt = typeof value.ledgerEntryId === 'string' && uuid.test(value.ledgerEntryId);
    if (value.status === recoveryStatuses[outcome] && (outcome === 'COMPLETED' ? receipt : value.ledgerEntryId === null)) {
      return { outcome, correlationId: value.correlationId, recoveryId: value.recoveryId };
    }
  }
  throw new Error('Wallet credit is unconfirmed. Refresh the deposit and check credit status. Reference ' + reference);
}
