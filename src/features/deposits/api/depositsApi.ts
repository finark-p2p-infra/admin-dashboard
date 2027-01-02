import { adminGet, apiRequest, DashboardApiError, isSafeReference } from '../../../shared/http/apiErrors';
import { parseFinancialEvidence, parseLosslessJson } from '../../fees/api/feesApi';
import { rehearsal } from '../../../shared/fullAmount';
import type { AdminSession } from '../../session/sessionApi';
import { matchAmountUnits, sameStoredAmount, validIncludedAmounts } from '../../../shared/utils/matchAmount';

export const depositGrants = {
  create: 'deposit.records.create', records: 'deposit.records.read', history: 'deposit.payment-history.read',
  approve: 'deposit.records.approve', reject: 'deposit.records.reject', payment: 'deposit.payment.check',
  'check-credit': 'deposit.wallet-credit.check', recover: 'deposit.wallet-credit.recover',
} as const;
export type ManagementAction = DepositAction | 'payment' | 'recover';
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
  createdByAdminId?: string | null; decidedByAdminId?: string | null;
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
  return object(value) && validSource(value)
    && [value.createdByAdminId, value.decidedByAdminId].every(id => id == null || (typeof id === 'string' && uuid.test(id)))
    && (value.recovery == null || validRecovery(value.recovery))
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

/** Permission checks use the signed session, even when several roles contribute different grants. */
export function hasDepositGrant(action: ManagementAction, session?: AdminSession): boolean {
  if (!session) return rehearsal;
  return !!session.csrf && session.account?.accountType === 'ADMIN' && uuid.test(session.account.id)
    && session.permissions.includes(depositGrants.records) && session.permissions.includes(depositGrants[action]);
}

/** Intersect the current record with the grant. Unknown creators and historical verifications cannot be approved. */
export function allowsDepositAction(action: ManagementAction, deposit: Deposit, session?: AdminSession): boolean {
  if (!hasDepositGrant(action, session)) return false;
  if (action === 'payment') return canCheckPayment(deposit);
  if (action === 'check-credit') return canCheckCredit(deposit);
  if (action === 'recover') return canRecover(deposit);
  if (rehearsal && !session) return deposit.paymentSource !== 'PROVIDER'
    && (deposit.status === 'PENDING' || (action === 'approve' && deposit.status === 'VERIFIED'));
  if (deposit.paymentSource !== 'MANUAL' || deposit.status !== 'PENDING' || deposit.decidedByAdminId) return false;
  return action === 'reject' || (matchAmountUnits(deposit.amount, 4) !== null && !!deposit.createdByAdminId && uuid.test(deposit.createdByAdminId)
    && deposit.createdByAdminId.toLowerCase() !== session?.account.id.toLowerCase());
}

/** Accept only the original decision fields. Stored data must never add an actor, price or posting override. */
export function validDecision(value: unknown): value is DepositAttempt {
  if (!object(value) || !object(value.body) || typeof value.depositId !== 'string' || !uuid.test(value.depositId)
      || value.depositId !== value.depositId.toLowerCase() || typeof value.key !== 'string' || !uuid.test(value.key)
      || value.key !== value.key.toLowerCase() || Object.keys(value).length !== 4) return false;
  const body = value.body;
  if (value.action === 'reject') return Object.keys(body).length === 1
    && typeof body.rejectionReason === 'string' && Boolean(body.rejectionReason.trim());
  return value.action === 'approve' && matchAmountUnits(body.confirmedAmount, 4) !== null
    && (body.adminNote === undefined || typeof body.adminNote === 'string')
    && Object.keys(body).every(key => key === 'confirmedAmount' || key === 'adminNote');
}

/** Issue one same-origin command. Leave enquiries completely bodyless and keep session proof out of storage. */
async function managementPost(action: ManagementAction, id: string, session?: AdminSession, signal?: AbortSignal,
  body?: object, key?: string) {
  if (!hasDepositGrant(action, session)) throw new DepositApiError('Access denied.', 403);
  if (!uuid.test(id) || id !== id.toLowerCase()) throw new Error('Invalid deposit ID.');
  const suffix = { approve: 'approve', reject: 'reject', 'check-credit': 'wallet-credit/retry',
    payment: 'payment/check', recover: 'wallet-credit/recover' }[action];
  const headers: Record<string, string> = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (key) headers['Idempotency-Key'] = key;
  if (session) headers['X-CSRF-TOKEN'] = session.csrf;
  const active = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15000)]);
  active.throwIfAborted();
  const result = await depositRequest(`/api/v1/admin/deposits/${id}/${suffix}`, {
    method: 'POST', mode: 'same-origin', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    referrerPolicy: 'no-referrer', headers, ...(body && { body: JSON.stringify(body) }), signal: active,
  });
  active.throwIfAborted();
  return result;
}

/** Preserve the accepted fee split across a receipt. Never treat a pending credit as a confirmed posting. */
function matchesPrice(deposit: Deposit, value: { pricing?: unknown; status?: unknown }): boolean {
  const price = value.pricing;
  if (!deposit.pricing) return price == null;
  return object(price) && price.currency === deposit.currency && sameStoredAmount(deposit.amount, price.grossAmount)
    && sameStoredAmount(deposit.pricing.feeAmount, price.feeAmount) && sameStoredAmount(deposit.pricing.netAmount, price.netAmount)
    && price.posted === (value.status === 'COMPLETED');
}

/** Ask the original provider only when Deposit explicitly permits an enquiry on this unresolved record. */
export function canCheckPayment(deposit: Deposit): boolean {
  const payment = deposit.payment;
  return deposit.paymentSource === 'PROVIDER' && deposit.status === 'PENDING' && !!payment?.canCheckStatus
    && !payment.reviewRequired && (payment.status === 'PENDING' || payment.status === 'UNKNOWN');
}

/** Send one explicit enquiry. A confirmed payment may trigger its first Wallet credit. */
export async function checkPayment(deposit: Deposit, session?: AdminSession, signal?: AbortSignal): Promise<Deposit & { payment: DepositPayment }> {
  if (!validDeposit(deposit) || !canCheckPayment(deposit)) throw new Error('Refresh this deposit before checking payment.');
  const { body, correlationId } = await managementPost('payment', deposit.depositId, session, signal);
  if (!validDeposit(body) || !body.payment || body.depositId !== deposit.depositId || body.userId !== deposit.userId
      || body.payment?.paymentId !== deposit.payment?.paymentId || body.payment?.provider !== deposit.payment?.provider
      || body.currency !== deposit.currency || !sameStoredAmount(body.amount, deposit.amount)
      || (session && (body.depositReference !== deposit.depositReference || body.paymentMethod !== deposit.paymentMethod
        || !matchesPrice(deposit, body)))) {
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
/** Bind decisions to current evidence before sending. Only a matching receipt can retire a saved key. */
export async function actOnDeposit(command: DepositCommand, deposit?: Deposit, session?: AdminSession,
  signal?: AbortSignal): Promise<DepositOutcome> {
  const decision = command.action !== 'check-credit';
  if (session || !rehearsal) {
    if (!hasDepositGrant(command.action, session)) throw new DepositApiError('Access denied.', 403);
    if (!deposit || !validDeposit(deposit) || deposit.depositId !== command.depositId
        || !allowsDepositAction(command.action, deposit, session) || (decision && !validDecision(command))
        || (command.action === 'approve' && !sameStoredAmount(deposit.amount, command.body.confirmedAmount))) {
      throw new Error('Review the latest deposit and original amount before continuing.');
    }
  } else if (decision && (!command.key || !['approve', 'reject'].includes(command.action))) {
    throw new Error('Invalid deposit action.');
  }
  const { body: value, correlationId } = await managementPost(command.action, command.depositId, session, signal,
    decision ? command.body : undefined, decision ? command.key : undefined);
  if (object(value) && value.depositId === command.depositId && (!session || (deposit
      && value.userId === deposit.userId && value.currency === deposit.currency && timestamp(value.updatedAt)
      && value.depositReference === deposit.depositReference && sameStoredAmount(deposit.amount, value.amount)
      && matchesPrice(deposit, value)))) {
    const { status } = value;
    if (command.action === 'reject') {
      if (status === 'REJECTED' && (!session || value.rejectionReason === command.body.rejectionReason)) return status;
    } else if ((!session || (value.walletCreditIdempotencyKey === 'deposit-credit-' + command.depositId
        && (command.action === 'check-credit' || (value.verifiedBy === session.account.id && timestamp(value.verifiedAt)))))
        && (status === 'CREDIT_PENDING' || status === 'COMPLETED' || status === 'FAILED_REQUIRES_REVIEW')) return status;
  }
  throw new Error('Deposit service returned an invalid action result. Reference ' + correlationId);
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
export async function recoverDeposit(deposit: Deposit, reason: string, confirmed: boolean, session?: AdminSession,
  signal?: AbortSignal) {
  const { recovery, depositId, userId, currency, amount } = deposit;
  if (!confirmed || !validRecoveryReason(reason) || !validDeposit(deposit) || !recovery || !canRecover(deposit)) {
    throw new Error('Review the current deposit and confirm payment before recovery.');
  }
  const { body: value, correlationId: reference } = await managementPost('recover', depositId, session, signal,
    { userId, currency, confirmedAmount: amount, version: recovery.version, recoveryId: recovery.reference,
      confirmation: 'PAYMENT_RECEIVED_AND_NOT_REVERSED', reason: reason.trim() });
  if (object(value) && value.depositId === depositId && (!session || matchesPrice(deposit, value))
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
