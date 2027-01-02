import { adminGet, apiRequest, DashboardApiError, isSafeReference } from '../../../shared/http/apiErrors';
import { parseFinancialEvidence, parseLosslessJson } from '../../fees/api/feesApi';
import { sameStoredAmount, validIncludedAmounts } from '../../../shared/utils/matchAmount';

export const depositGrants = { create: 'deposit.records.create', records: 'deposit.records.read', history: 'deposit.payment-history.read' } as const;
export const depositStatuses = ['PENDING', 'VERIFIED', 'CREDIT_PENDING', 'FAILED_REQUIRES_REVIEW',
  'FAILED', 'REJECTED', 'COMPLETED', 'INITIATED'];

interface RecoveryView {
  action: 'RECOVER' | 'RESUME' | 'WAIT' | 'NONE';
  reference: string | null;
  version: string;
}
export type PaymentSource = 'MANUAL' | 'PROVIDER';
export type PaymentStatus = 'SUCCESS' | 'PENDING' | 'REJECTED' | 'UNKNOWN';
export interface DepositPayment {
  paymentId: string; provider: string; providerReference: string | null; status: PaymentStatus;
  simulated: boolean; confirmedAt: string | null; reviewRequired: boolean; canCheckStatus: boolean;
  walletCreditReference: string; walletLedgerReference: string | null; createdAt: string; updatedAt: string;
}
export interface PaymentEvent {
  eventId: string; paymentId: string; providerEventId: string | null; type: string; status: PaymentStatus;
  code: string | null; message: string; providerEventAt: string | null; receivedAt: string;
  decision: string; correlationId: string;
}
export interface Deposit {
  paymentSource?: PaymentSource; paymentMethod?: 'INTERAC' | 'BANK_TRANSFER'; payment?: DepositPayment | null;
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
  const refused = error.status === 409 && error.confirmedRefusal;
  return error.status >= 400 && error.status < 500 && (![404, 408, 409, 429].includes(error.status) || refused);
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const decimal = /^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
/** Check an untrusted JSON value before accessing its properties. */
function object(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value); }
export const priceChanged = 'Deposit amounts have changed. Preview and confirm the deposit again.';
export const eligibilityRefused = 'An active customer and matching active wallet are required.';
export const providerUnavailable = 'Provider funding is unavailable. No deposit was created.';

/** Require exact service refusals before releasing a saved instruction. Generic conflicts remain unresolved. */
export async function depositRequest(path: string, init: RequestInit) {
  return apiRequest(path, { service: 'Deposit', init, parse: parseLosslessJson, error: DepositApiError, uncertain: '',
    expectedStatus: path === '/api/v1/deposits' ? 201 : 200,
    confirmsRefusal: (body, status) => status === 409 && !('detail' in body || 'errorCode' in body || 'code' in body)
      && ((path.endsWith('/approve') && body.message === 'Confirmed amount does not match deposit amount')
        || (path === '/api/v1/deposits' && body.status === 409 && body.path === path
          && (body.message === priceChanged || body.message === providerUnavailable || body.message === eligibilityRefused))),
  });
}
/** Keep older deposits viewable, but accept a recovery only with its server-issued version and reference. */
function validRecovery(value: unknown): value is RecoveryView {
  return object(value) && typeof value.version === 'string' && /^\d{1,19}$/.test(value.version)
    && typeof value.action === 'string' && ['RECOVER', 'RESUME', 'WAIT', 'NONE'].includes(value.action)
    && ((value.reference === null && (value.action === 'RECOVER' || value.action === 'NONE'))
      || (typeof value.reference === 'string' && uuid.test(value.reference)));
}

/** Return true only for outcomes recognized by the collection contract. */
export function isPaymentStatus(status: unknown): status is PaymentStatus {
  return status === 'PENDING' || status === 'UNKNOWN' || status === 'REJECTED' || status === 'SUCCESS';
}

/** Collection evidence and the deposit state must agree before reporting a credit or definitive refusal. */
export function matchesCollection(status: unknown, collection: unknown): boolean {
  if (!isPaymentStatus(collection)) return false;
  if (collection === 'REJECTED') return status === 'REJECTED';
  if (collection === 'SUCCESS') return status === 'VERIFIED' || status === 'CREDIT_PENDING'
    || status === 'COMPLETED' || status === 'FAILED_REQUIRES_REVIEW';
  return status === 'PENDING';
}

/** Check dates before feeding the event timeline and status views. */
function timestamp(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

/** Keep payment identifiers and sanitized event descriptions bounded and single-line. */
function displayText(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 512 && Boolean(value.trim()) && !/\p{Cc}/u.test(value);
}

/** Require provider evidence for provider deposits. A legacy manual response carries no payment record. */
function validSource(row: Record<string, unknown>): boolean {
  const payment = row.payment;
  if (row.paymentMethod !== undefined && row.paymentMethod !== 'INTERAC' && row.paymentMethod !== 'BANK_TRANSFER') return false;
  if (row.paymentSource === undefined || row.paymentSource === 'MANUAL') return payment == null;
  return row.paymentSource === 'PROVIDER' && row.paymentMethod !== undefined && object(payment)
    && typeof payment.paymentId === 'string' && uuid.test(payment.paymentId)
    && displayText(payment.provider) && (payment.providerReference == null || displayText(payment.providerReference))
    && payment.simulated === true && matchesCollection(row.status, payment.status)
    && (payment.status === 'SUCCESS' ? timestamp(payment.confirmedAt) && !!payment.providerReference : payment.confirmedAt == null)
    && typeof payment.reviewRequired === 'boolean' && typeof payment.canCheckStatus === 'boolean'
    && payment.walletCreditReference === 'deposit-credit-' + row.depositId
    && (row.status === 'COMPLETED' ? payment.status === 'SUCCESS' && typeof payment.walletLedgerReference === 'string'
      && uuid.test(payment.walletLedgerReference) : payment.walletLedgerReference == null)
    && timestamp(payment.createdAt) && timestamp(payment.updatedAt);
}

/** Verify payment evidence and included pricing. Only a completed credit can confirm a posting. */
function validDeposit(value: unknown): value is Deposit {
  return object(value) && validSource(value) && (value.recovery == null || validRecovery(value.recovery))
    && typeof value.depositId === 'string' && uuid.test(value.depositId)
    && typeof value.userId === 'string' && uuid.test(value.userId) && typeof value.depositReference === 'string'
    && (value.externalBankReference === null || typeof value.externalBankReference === 'string')
    && (value.proofFileUrl === null || typeof value.proofFileUrl === 'string')
    && typeof value.currency === 'string' && typeof value.amount === 'string' && decimal.test(value.amount)
    && (value.pricing == null || (object(value.pricing) && value.pricing.currency === value.currency
      && sameStoredAmount(value.amount, value.pricing.grossAmount)
      && validIncludedAmounts(value.pricing.grossAmount, value.pricing.feeAmount, value.pricing.netAmount)
      && value.pricing.posted === (value.status === 'COMPLETED')))
    && typeof value.status === 'string' && depositStatuses.includes(value.status) && timestamp(value.createdAt);
}

/** Read stored Deposit evidence losslessly and cancel when the page, grant or selection changes. */
function depositRead(path: string, signal?: AbortSignal) {
  return adminGet(path, { service: 'Deposit', error: DepositApiError, parse: parseFinancialEvidence }, signal);
}

/** Load one status page. Reject mismatched filters, duplicate records and inconsistent page metadata. */
export async function listDeposits(status: string, page: number, signal?: AbortSignal): Promise<DepositPage> {
  if (!depositStatuses.includes(status)) throw new Error('Invalid deposit status.');
  if (!Number.isSafeInteger(page) || page < 0 || page > 2147483647) throw new Error('Invalid page.');
  const params = new URLSearchParams({ status, page: String(page), size: '20' });
  const { body: value, correlationId } = await depositRead(`/api/v1/admin/deposits?${params}`, signal);
  if (!object(value) || !Array.isArray(value.content) || !value.content.every(validDeposit)
      || value.content.some(row => row.status !== status)
      || new Set(value.content.map(row => row.depositId)).size !== value.content.length) {
    throw new Error('Deposit service returned an invalid list. Reference ' + correlationId);
  }
  // The lossless parser preserves JSON number tokens as strings, including page counters.
  const totalElements = Number(value.totalElements);
  if (value.page !== String(page) || value.size !== '20' || typeof value.totalElements !== 'string'
      || !/^(0|[1-9]\d*)$/.test(value.totalElements) || !Number.isSafeInteger(totalElements)
      || value.content.length !== Math.max(0, Math.min(20, totalElements - page * 20))) {
    throw new Error('Deposit service returned invalid pagination. Reference ' + correlationId);
  }
  return { content: value.content, page, size: 20, totalElements };
}
/** Retrieve the selected deposit even after it leaves the queue. Abort when the selection changes. */
export async function getDeposit(id: string, signal?: AbortSignal): Promise<Deposit> {
  if (!uuid.test(id) || id !== id.toLowerCase()) throw new Error('Enter a valid deposit ID.');
  const { body: value, correlationId } = await depositRead(`/api/v1/admin/deposits/${id}`, signal);
  if (!validDeposit(value) || value.depositId !== id) throw new Error('Deposit service returned invalid deposit details. Reference ' + correlationId);
  return value;
}

/** Ask the original provider only when Deposit explicitly permits an enquiry on this unresolved record. */
export function canCheckPayment(deposit: Deposit): boolean {
  const payment = deposit.payment;
  return deposit.paymentSource === 'PROVIDER' && deposit.status === 'PENDING' && !!payment?.canCheckStatus
    && !payment.reviewRequired && (payment.status === 'PENDING' || payment.status === 'UNKNOWN');
}

/** Send one explicit enquiry. A confirmed payment may trigger its first Wallet credit. */
export async function checkPayment(deposit: Deposit): Promise<Deposit & { payment: DepositPayment }> {
  if (!validDeposit(deposit) || !canCheckPayment(deposit)) throw new Error('Refresh this deposit before checking payment.');
  const path = `/api/v1/admin/deposits/${deposit.depositId}/payment/check`;
  const { body, correlationId } = await depositRequest(path, { method: 'POST', redirect: 'error' });
  if (!validDeposit(body) || !body.payment || body.depositId !== deposit.depositId || body.userId !== deposit.userId
      || body.payment?.paymentId !== deposit.payment?.paymentId || body.payment?.provider !== deposit.payment?.provider
      || body.currency !== deposit.currency || !sameStoredAmount(body.amount, deposit.amount)) {
    throw new Error('Unable to confirm the payment result. Reference ' + correlationId);
  }
  return { ...body, payment: body.payment };
}

/** Verify each delivery belongs to the selected payment, preserving duplicate provider event IDs. */
function validEvent(value: unknown, paymentId: string): value is PaymentEvent {
  return object(value) && value.paymentId === paymentId && typeof value.eventId === 'string' && uuid.test(value.eventId)
    && (value.providerEventId == null || displayText(value.providerEventId)) && displayText(value.type)
    && isPaymentStatus(value.status) && (value.code == null || displayText(value.code)) && displayText(value.message)
    && (value.providerEventAt == null || timestamp(value.providerEventAt)) && timestamp(value.receivedAt)
    && displayText(value.decision) && isSafeReference(value.correlationId);
}

/** Read only the selected payment's recorded deliveries in receipt order. Cancel when its dialog closes. */
export async function getPaymentHistory(depositId: string, paymentId: string, signal?: AbortSignal): Promise<PaymentEvent[]> {
  if (!uuid.test(depositId) || depositId !== depositId.toLowerCase() || !uuid.test(paymentId)) {
    throw new Error('Select a valid provider payment.');
  }
  const { body, correlationId } = await depositRead(`/api/v1/admin/deposits/${depositId}/payment/history`, signal);
  if (!Array.isArray(body) || !body.every(event => validEvent(event, paymentId))
      || new Set(body.map(event => event.eventId)).size !== body.length) {
    throw new Error('Unable to read payment history. Reference ' + correlationId);
  }
  return body;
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
  if (deposit.paymentSource === 'PROVIDER' && (deposit.payment?.status !== 'SUCCESS' || deposit.payment.reviewRequired)) return false;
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
