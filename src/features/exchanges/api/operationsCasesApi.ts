import { exchangeRead, rehearsal } from './exchangeRead';
import { parseLosslessJson } from '../../fees/api/feesApi';

export type SettlementOutcome = 'UNKNOWN' | 'FENCED' | 'SETTLED';
export type CaseRecoveryStatus = 'OFFER_PENDING' | 'WALLET_PENDING' | 'COMPLETED';
export type ReservationRecoveryOutcome = 'FUNDS_RETURNED' | 'NO_FUNDS_RESERVED';

// Matching supplies an action code, never a URL or request payload.
const caseRoutes = {
  REVIEW_DISPATCH: 'review-interrupted-dispatch',
  RECOVER_RESERVATION: 'reservation-recovery',
  RECOVER_CLAIM: 'claim-recovery',
  STOP_SETTLEMENT: 'stop-before-dispatch',
  RECONCILE_SETTLEMENT: 'reconcile-settlement',
  RECOVER_RELEASE: 'release-recovery',
} as const;
export type CaseAction = keyof typeof caseRoutes | 'COMPENSATE';
export type CaseActionReceipt = { correlationId: string } & (
  { recovery: OperationsCaseRecovery } | { outcome: 'REQUIRES_REVIEW' | 'RECONCILED' | 'STOPPED_BEFORE_DISPATCH' }
);

export interface OperationsExchangeCaseFilters {
  offerId?: string;
  batchId?: string;
  transactionId?: string;
  page?: number;
  size?: number;
}

export interface OperationsAuditFilters { auditPage?: number; auditSize?: number }

export interface OperationsCasePage<T> { items: T[]; page: number; size: number; hasNext: boolean }

export interface OperationsExchangeCaseSummary {
  matchId: string;
  batchId: string;
  path: 'QUOTED' | 'MANUAL_BATCH';
  customerId: string;
  offerId: string;
  transactionId: string | null;
  matchingStatus: string;
  operationPhase: string | null;
  holdReason: string | null;
  sourceCurrency: string;
  sourceAmount: string;
  targetCurrency: string;
  targetAmount: string;
  openedAt: string;
  ageSeconds: number;
  heldAt: string | null;
  dispatchStartedAt: string | null;
  recoveryId: string | null;
  recoveryStatus: CaseRecoveryStatus | null;
  recoveryUpdatedAt: string | null;
  lastRecordedEvidence: { outcome: SettlementOutcome; recordedAt: string } | null;
}

export interface OperationsCaseAuditEntry {
  id: string;
  matchId: string;
  transactionId: string | null;
  recoveryId: string | null;
  actorId: string;
  actorRole: 'CUSTOMER' | 'OPERATIONS' | 'INVESTIGATOR';
  action: 'INVESTIGATE' | 'RECOVER';
  decision: 'STARTED' | 'OBSERVED' | 'DECLINED' | 'PENDING' | 'COMPLETED';
  evidenceOutcome: SettlementOutcome | null;
  evidenceAt: string | null;
  beforeState: string;
  afterState: string | null;
  reason: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface OperationsCaseFee {
  userId: string;
  feeCalculationId: string;
  currency: string;
  deductionSource: 'SEND' | 'RECEIVE' | 'AVAILABLE';
  lockedAmount: string;
  chargedAmount: string | null;
  debitLedgerEntryId: string | null;
  revenueEntryId: string | null;
}

export interface OperationsCaseRecovery {
  recoveryId: string;
  batchId: string;
  matchId: string;
  transactionId: string | null;
  status: CaseRecoveryStatus;
  offerOutcome: 'CAPACITY_RESTORED' | 'INACTIVE_CLAIM_ACKNOWLEDGED' | 'ALREADY_RELEASED'
    | 'CLAIM_BLOCKED' | 'INACTIVE_CLAIM_HELD' | 'CLAIM_REJECTED' | null;
  reservationOutcome?: ReservationRecoveryOutcome | null;
  reason: string | null;
  releasedAmount: string | null;
  currency: string;
  initiatedBy: string | null;
  initiatedRole: 'CUSTOMER' | 'OPERATIONS';
  createdAt: string;
  updatedAt: string;
}

export interface OperationsExchangeCase {
  summary: OperationsExchangeCaseSummary;
  evidence: {
    matchId: string;
    offerId: string;
    transactionId: string | null;
    matchingStatus: string;
    operationPhase: string | null;
    sourceAmount: string;
    targetAmount: string;
    settlementOutcome: SettlementOutcome;
    eligibleForRecovery: boolean;
    fees: OperationsCaseFee[];
    recovery: OperationsCaseRecovery | null;
  };
  actions: { canInvestigate: boolean; canRecover: boolean; available?: CaseAction[]; reason?: string | null };
  audit: OperationsCasePage<OperationsCaseAuditEntry>;
  correlationId: string;
}

const casesPath = rehearsal ? '/internal/matching/operations/exchange-cases' : '/api/v1/admin/exchange-cases';
const invalidResponse = 'Matching returned invalid exchange case data.';
const correlationHeader = 'X-Correlation-Id';
type CaseSnapshot = Pick<OperationsExchangeCase, 'summary' | 'evidence' | 'actions'>;

export class OperationsCaseError extends Error {
  /** Keep a safe trace reference for a failed request or an outcome that needs verification. */
  constructor(message: string, public readonly correlationId: string) { super(message); }
}

/** Check whether a case, batch or Settlement reference has the service UUID shape. */
export function isOperationsCaseId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

/** Restrict property reads to untrusted JSON objects. */
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Check the service currency code without interpreting the amount. */
function currency(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z]{3}$/.test(value);
}

/** Keep original numeric text through validation, including BigDecimal's exponent form. */
function amount(value: unknown): value is string {
  return typeof value === 'string' && /^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(value);
}

/** Accept timestamp strings the browser can display and keep the original value. */
function timestamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    && Number.isFinite(Date.parse(value));
}

/** Recognize structured service state and reason labels without accepting arbitrary messages. */
function code(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value);
}

/** Check nullable fields that Matching always supplies in its case DTO. */
function nullable(value: unknown, check: (value: unknown) => boolean): boolean {
  return value === null || check(value);
}

/** Validate Settlement's three authoritative outcome categories. */
function outcome(value: unknown): value is SettlementOutcome {
  return value === 'UNKNOWN' || value === 'FENCED' || value === 'SETTLED';
}

/** Recognize the separate durable C2 recovery stages. */
function recoveryStatus(value: unknown): value is CaseRecoveryStatus {
  return value === 'OFFER_PENDING' || value === 'WALLET_PENDING' || value === 'COMPLETED';
}

/** Convert counts and page indexes only, leaving monetary values as exact text. */
function count(value: unknown): number {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) throw new Error(invalidResponse);
  const result = Number(value);
  if (!Number.isSafeInteger(result)) throw new Error(invalidResponse);
  return result;
}

/** Read the persisted case summary, including historical evidence separate from current state. */
function summary(value: unknown): OperationsExchangeCaseSummary {
  if (!record(value)
      || !['matchId', 'batchId', 'customerId', 'offerId'].every(key => isOperationsCaseId(value[key]))
      || !['transactionId', 'recoveryId'].every(key => nullable(value[key], isOperationsCaseId))
      || (value.path !== 'QUOTED' && value.path !== 'MANUAL_BATCH')
      || !code(value.matchingStatus) || !nullable(value.operationPhase, code) || !nullable(value.holdReason, code)
      || !currency(value.sourceCurrency) || !currency(value.targetCurrency)
      || !amount(value.sourceAmount) || !amount(value.targetAmount) || !timestamp(value.openedAt)
      || !['heldAt', 'dispatchStartedAt', 'recoveryUpdatedAt'].every(key => nullable(value[key], timestamp))
      || !nullable(value.recoveryStatus, recoveryStatus)) throw new Error(invalidResponse);
  const observed = value.lastRecordedEvidence;
  if (observed !== null && (!record(observed) || !outcome(observed.outcome) || !timestamp(observed.recordedAt))) {
    throw new Error(invalidResponse);
  }
  return { ...value, ageSeconds: count(value.ageSeconds) } as unknown as OperationsExchangeCaseSummary;
}

/** Require the original actor, timestamps and structured decision on durable audit entries. */
function auditEntry(value: unknown): OperationsCaseAuditEntry {
  if (!record(value) || !['id', 'matchId', 'actorId'].every(key => isOperationsCaseId(value[key]))
      || !['transactionId', 'recoveryId'].every(key => nullable(value[key], isOperationsCaseId))
      || !['CUSTOMER', 'OPERATIONS', 'INVESTIGATOR'].some(role => role === value.actorRole)
      || (value.action !== 'INVESTIGATE' && value.action !== 'RECOVER')
      || !['STARTED', 'OBSERVED', 'DECLINED', 'PENDING', 'COMPLETED'].some(decision => decision === value.decision)
      || !nullable(value.evidenceOutcome, outcome) || !nullable(value.evidenceAt, timestamp)
      || !code(value.beforeState) || !nullable(value.afterState, code) || !nullable(value.reason, code)
      || !timestamp(value.startedAt) || !nullable(value.finishedAt, timestamp)) throw new Error(invalidResponse);
  return value as unknown as OperationsCaseAuditEntry;
}

/** Check confirmed and missing fee evidence while preserving locked and charged decimals independently. */
function feeEvidence(value: unknown): value is OperationsCaseFee {
  return record(value) && isOperationsCaseId(value.userId) && isOperationsCaseId(value.feeCalculationId)
    && currency(value.currency) && ['SEND', 'RECEIVE', 'AVAILABLE'].some(source => source === value.deductionSource)
    && amount(value.lockedAmount) && nullable(value.chargedAmount, amount)
    && nullable(value.debitLedgerEntryId, isOperationsCaseId) && nullable(value.revenueEntryId, isOperationsCaseId);
}

/** Read the decimal significand without converting an exact amount into a floating-point number. */
function zero(value: string): boolean {
  return !/[1-9]/.test(value.split(/[eE]/, 1)[0]);
}

/** Match the durable receipt to the original principals and the expected step of this exact leg. */
function recovery(value: unknown, owner: OperationsExchangeCaseSummary): value is OperationsCaseRecovery {
  if (!record(value) || !isOperationsCaseId(value.recoveryId) || value.batchId !== owner.batchId
      || value.matchId !== owner.matchId || value.transactionId !== owner.transactionId
      || (owner.recoveryId !== null && value.recoveryId !== owner.recoveryId)
      || !recoveryStatus(value.status) || value.currency !== owner.sourceCurrency || !nullable(value.reason, code)
      || !nullable(value.initiatedBy, isOperationsCaseId)
      || (value.initiatedRole !== 'CUSTOMER' && value.initiatedRole !== 'OPERATIONS')
      || !timestamp(value.createdAt) || !timestamp(value.updatedAt)) return false;

  const completed = value.status === 'COMPLETED';
  const absent = value.reservationOutcome === 'NO_FUNDS_RESERVED';
  if (completed) {
    // Matching stores both principals and releases at the same fixed decimal scale.
    if (value.reason !== null || !amount(value.releasedAmount)
        || (absent ? !zero(value.releasedAmount) : zero(value.releasedAmount) || value.releasedAmount !== owner.sourceAmount)) return false;
  } else if (value.releasedAmount !== null || value.reservationOutcome != null) return false;

  const offerPending = value.status === 'OFFER_PENDING';
  const offer = value.offerOutcome;
  if (owner.transactionId !== null) {
    return value.reservationOutcome == null && (offerPending ? offer === null
      : offer === 'CAPACITY_RESTORED' || offer === 'INACTIVE_CLAIM_ACKNOWLEDGED' || offer === 'ALREADY_RELEASED');
  }
  if (value.initiatedRole !== 'OPERATIONS'
      || (completed ? !absent && value.reservationOutcome !== 'FUNDS_RETURNED' : value.reservationOutcome !== null)) return false;
  switch (owner.operationPhase) {
    case 'PLANNED': return !offerPending && offer === null;
    case 'RESERVED': return !absent && (offerPending ? offer === null
      : offer === 'CLAIM_BLOCKED' || offer === 'CAPACITY_RESTORED' || offer === 'INACTIVE_CLAIM_HELD');
    case 'RELEASING': return !absent && !offerPending && offer === 'CLAIM_REJECTED';
    default: return false;
  }
}

/** Identify the pre-transaction review phase using Matching's recorded evidence. */
function isReserveStage(evidence: OperationsExchangeCase['evidence']): boolean {
  return evidence.transactionId === null && evidence.matchingStatus === 'REQUIRES_REVIEW'
    && evidence.operationPhase === 'PLANNED' && evidence.settlementOutcome === 'UNKNOWN';
}

/** Expose the original reservation write only when the service still authorizes that exact action. */
export function canRecoverReservation({ summary, evidence, actions }: CaseSnapshot): boolean {
  return summary.transactionId === null && isReserveStage(evidence)
    && actions.canRecover && evidence.eligibleForRecovery && evidence.recovery?.status !== 'COMPLETED'
    && !actions.reason && (actions.available === undefined || actions.available[0] === 'RECOVER_RESERVATION');
}

/** Only fee-free direct legs may omit fee evidence. Quotes require distinct zero charges for both participants. */
function hasZeroFees(fees: OperationsCaseFee[], owner: OperationsExchangeCaseSummary): boolean {
  if (fees.length === 0) return owner.path === 'MANUAL_BATCH';
  return (fees.length === 2 && fees.some(fee => fee.userId === owner.customerId) && fees[0].userId !== fees[1].userId
    && fees[0].feeCalculationId !== fees[1].feeCalculationId && fees.every(fee =>
      fee.chargedAmount !== null && zero(fee.chargedAmount) && fee.debitLedgerEntryId === null && fee.revenueEntryId === null));
}

/** Validate Matching's explicit decision against the displayed case. Older servers support reservation recovery only. */
export function caseAction(item: CaseSnapshot): CaseAction | null {
  const { summary, evidence, actions } = item;
  const { operationPhase: phase, transactionId, settlementOutcome: outcome } = evidence;
  if (actions.reason || evidence.recovery?.status === 'COMPLETED' || summary.recoveryStatus === 'COMPLETED'
      || summary.transactionId !== transactionId || summary.matchingStatus !== evidence.matchingStatus
      || summary.operationPhase !== phase || summary.matchId !== evidence.matchId || summary.offerId !== evidence.offerId
      || summary.sourceAmount !== evidence.sourceAmount || summary.targetAmount !== evidence.targetAmount) return null;
  const action = actions.available?.[0];
  if (action === 'REVIEW_DISPATCH') {
    return summary.matchingStatus === 'DISPATCH_PENDING' && summary.dispatchStartedAt && phase && !evidence.recovery ? action : null;
  }
  // A prepared transaction recovery can retain its dispatch marker. Only its verified resume is valid.
  const prepared = action === 'COMPENSATE' && summary.matchingStatus === 'DISPATCH_PENDING'
    && summary.dispatchStartedAt && phase === 'TRANSACTION_REQUESTED' && evidence.recovery
    && summary.recoveryId === evidence.recovery.recoveryId && summary.recoveryStatus === evidence.recovery.status;
  if (!prepared && (summary.matchingStatus !== 'REQUIRES_REVIEW' || summary.dispatchStartedAt !== null)) return null;
  if (canRecoverReservation(item)) return 'RECOVER_RESERVATION';
  if (!transactionId) {
    if (outcome !== 'UNKNOWN') return null;
    if (action === 'RECOVER_CLAIM' && phase === 'RESERVED') return action;
    if (action === 'RECOVER_RELEASE' && phase === 'RELEASING') return action;
    return null;
  }
  switch (action) {
    case 'STOP_SETTLEMENT':
      return !evidence.recovery && summary.path === 'QUOTED' && outcome === 'UNKNOWN'
        && (phase === 'CLAIMED' || phase === 'TRANSACTION_REQUESTED') ? action : null;
    case 'RECONCILE_SETTLEMENT':
      return !evidence.recovery && phase === 'TRANSACTION_REQUESTED' && outcome === 'SETTLED' ? action : null;
    case 'COMPENSATE':
      return actions.canRecover && evidence.eligibleForRecovery && outcome === 'FENCED' && hasZeroFees(evidence.fees, summary)
        && (phase === 'TRANSACTION_REQUESTED' || phase === 'RESTORING' || phase === 'RELEASING') ? action : null;
    default: return null;
  }
}

/** Validate current evidence and its exact case references before exposing financial status. */
function legEvidence(value: unknown, owner: OperationsExchangeCaseSummary): OperationsExchangeCase['evidence'] {
  if (!record(value) || value.matchId !== owner.matchId || value.offerId !== owner.offerId
      || !nullable(value.transactionId, isOperationsCaseId) || !code(value.matchingStatus)
      || !nullable(value.operationPhase, code) || !amount(value.sourceAmount) || !amount(value.targetAmount)
      || !outcome(value.settlementOutcome) || typeof value.eligibleForRecovery !== 'boolean'
      || !Array.isArray(value.fees) || !value.fees.every(feeEvidence)) throw new Error(invalidResponse);
  if (owner.transactionId !== null && value.transactionId !== null && owner.transactionId !== value.transactionId) {
    throw new Error(invalidResponse);
  }
  if (value.recovery !== null && (!recovery(value.recovery, owner)
      || value.recovery.transactionId !== value.transactionId)) throw new Error(invalidResponse);
  const result = value as unknown as OperationsExchangeCase['evidence'];
  if (result.eligibleForRecovery && result.settlementOutcome !== 'FENCED'
      && (owner.transactionId !== null || !isReserveStage(result))) throw new Error(invalidResponse);
  return result;
}

/** Validate pagination against the page requested and convert only the numeric metadata. */
function casePage<T>(value: unknown, page: number, size: number, readItem: (item: unknown) => T): OperationsCasePage<T> {
  if (!record(value) || !Array.isArray(value.items) || value.items.length > size
      || count(value.page) !== page || count(value.size) !== size || typeof value.hasNext !== 'boolean') {
    throw new Error(invalidResponse);
  }
  return { items: value.items.map(readItem), page, size, hasNext: value.hasNext };
}

/** Bound page inputs to the service's maximum size and JDBC offset. */
function validatePage(page: number, size: number): void {
  if (!Number.isSafeInteger(page) || page < 0 || !Number.isInteger(size)
      || size < 1 || size > 100 || page * size > 2_147_483_647) {
    throw new Error('Enter a valid operations case page.');
  }
}

/** Call a fixed Matching route with a fresh trace and no actor or body. Only the trusted proxy sets identity. */
async function caseRequest(path: string, method: 'GET' | 'POST', signal?: AbortSignal) {
  const requestId = crypto.randomUUID();
  let response: Response;
  try {
    response = await fetch(path, {
      method, credentials: 'same-origin', redirect: 'error', cache: 'no-store',
      headers: { Accept: 'application/json', [correlationHeader]: requestId }, signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    console.warn('Matching case request did not return a response', { method, correlationId: requestId });
    throw new OperationsCaseError(method === 'GET' ? 'Unable to reach Matching for exchange case review.'
      : 'Action outcome unknown. Refresh evidence before retrying.', requestId);
  }
  const returnedId = response.headers.get(correlationHeader);
  return { response, correlationId: isOperationsCaseId(returnedId) ? returnedId : requestId };
}

/** Report case read failures with a trace and safe troubleshooting steps for the shared dashboard operator. */
async function readCase<T>(path: string, signal: AbortSignal | undefined,
  parse: (data: unknown, reference: string) => T): Promise<T> {
  if (!rehearsal) {
    const { body, correlationId } = await exchangeRead(path, signal);
    try { return parse(body, correlationId); }
    catch { throw new OperationsCaseError(invalidResponse, correlationId); }
  }
  const { response, correlationId } = await caseRequest(path, 'GET', signal);
  const status = response.status;
  if (status !== 200) {
    const message = status === 401 || status === 403 ? 'Access to exchange cases was denied.'
      : status === 404 && path.startsWith(casesPath + '/') ? 'The exchange case or its route was not found. Check the match ID and Matching service URL.'
      : status === 404 || status === 503 ? 'Exchange cases are unavailable. Check the dashboard admin ID and Matching service.'
      : `Unable to load exchange cases (HTTP ${status}).`;
    throw new OperationsCaseError(message, correlationId);
  }
  try { return parse(parseLosslessJson(await response.text()), correlationId); }
  catch (error) {
    if (signal?.aborted) throw error;
    throw new OperationsCaseError(invalidResponse, correlationId);
  }
}

/** Search the unresolved case queue using the service's exact offer, batch and transaction filters. */
export async function searchOperationsExchangeCases(filters: OperationsExchangeCaseFilters = {},
  signal?: AbortSignal): Promise<OperationsCasePage<OperationsExchangeCaseSummary>> {
  const page = filters.page ?? 0;
  const size = filters.size ?? 25;
  validatePage(page, size);
  const query = new URLSearchParams({ page: String(page), size: String(size) });
  for (const [key, id, label] of [
    ['offerId', filters.offerId, 'offer ID'],
    ['batchId', filters.batchId, 'batch ID'],
    ['transactionId', filters.transactionId, 'Settlement transaction ID'],
  ] as const) {
    if (id === undefined) continue;
    if (!isOperationsCaseId(id)) throw new Error(`Enter a valid ${label}.`);
    query.set(key, id.toLowerCase());
  }
  return readCase(`${casesPath}?${query}`, signal, data => casePage(data, page, size, row => {
    const entry = summary(row);
    // An older Matching server may ignore the offer filter. Never show unrelated cases under this offer.
    if (filters.offerId && entry.offerId.toLowerCase() !== filters.offerId.toLowerCase()) throw new Error(invalidResponse);
    return entry;
  }));
}

/** Load one case by the original match ID and return refreshed evidence with paginated audit history. */
export async function getOperationsExchangeCase(matchId: string, filters: OperationsAuditFilters = {},
  signal?: AbortSignal): Promise<OperationsExchangeCase> {
  if (!isOperationsCaseId(matchId)) throw new Error('Enter a valid match ID.');
  const page = filters.auditPage ?? 0;
  const size = filters.auditSize ?? 25;
  validatePage(page, size);
  const id = matchId.toLowerCase();
  const query = new URLSearchParams({ auditPage: String(page), auditSize: String(size) });
  return readCase(`${casesPath}/${id}?${query}`, signal, (value, correlationId) => {
    if (!record(value) || !record(value.actions)) throw new Error(invalidResponse);
    const { canInvestigate, canRecover, available, reason } = value.actions;
    const current = summary(value.summary);
    const evidence = legEvidence(value.evidence, current);
    const audit = casePage(value.audit, page, size, auditEntry);
    if (current.matchId !== id || audit.items.some(entry => entry.matchId !== id)
        || typeof canInvestigate !== 'boolean' || typeof canRecover !== 'boolean'
        || (canRecover && !evidence.eligibleForRecovery)) throw new Error(invalidResponse);

    const actions: OperationsExchangeCase['actions'] = { canInvestigate, canRecover };
    if (available !== undefined || reason !== undefined) {
      if (!Array.isArray(available) || available.length > 1 || !nullable(reason, code)
          || !available.every(key => code(key) && (key === 'COMPENSATE' || Object.hasOwn(caseRoutes, key)))) {
        throw new Error(invalidResponse);
      }
      actions.available = available;
      actions.reason = reason as string | null;
    }
    const item = { summary: current, evidence, actions, audit, correlationId };
    // Evidence may describe a possible action. A signed-in read never grants it.
    if (!rehearsal) return { ...item, actions: { canInvestigate: false, canRecover: false, reason: actions.reason } };
    if (actions.available?.length && !caseAction(item)) throw new Error(invalidResponse);
    return item;
  });
}

/** Verify the specific effect confirmed by Matching. A review or stop never authorizes a release. */
function receipt(item: CaseSnapshot, action: CaseAction, status: number, data: unknown,
  correlationId: string): CaseActionReceipt {
  const owner = item.summary;
  if (record(data) && data.matchId === owner.matchId && status === 200) {
    if (action === 'REVIEW_DISPATCH' && data.operationPhase === owner.operationPhase
        && data.matchingStatus === 'REQUIRES_REVIEW') return { outcome: data.matchingStatus, correlationId };
    if (data.transactionId === owner.transactionId) {
      if (action === 'STOP_SETTLEMENT' && data.outcome === 'STOPPED_BEFORE_DISPATCH') return { outcome: data.outcome, correlationId };
      if (action === 'RECONCILE_SETTLEMENT' && data.outcome === 'RECONCILED') return { outcome: data.outcome, correlationId };
    }
  }
  if (action !== 'REVIEW_DISPATCH' && action !== 'STOP_SETTLEMENT' && action !== 'RECONCILE_SETTLEMENT'
      && recovery(data, owner) && (data.status === 'COMPLETED') === (status === 200)
      && (!item.evidence.recovery || item.evidence.recovery.recoveryId === data.recoveryId)) {
    return { recovery: data, correlationId };
  }
  throw new OperationsCaseError('Matching returned an invalid recovery result. Refresh case evidence.', correlationId);
}

/** Submit one explicitly confirmed action without retries. Matching rechecks current authority and original terms. */
export async function submitCaseAction({ item, action }: { item: OperationsExchangeCase; action: CaseAction }): Promise<CaseActionReceipt> {
  const { matchId, batchId } = item.summary;
  if (!rehearsal || !action || !isOperationsCaseId(matchId) || !isOperationsCaseId(batchId) || action !== caseAction(item)) {
    throw new OperationsCaseError('Refresh case evidence before choosing an action.', item.correlationId);
  }
  const path = action === 'COMPENSATE' ? `/internal/matching/recovery/batches/${batchId}/legs/${matchId}/recovery`
    : `${casesPath}/${matchId}/${caseRoutes[action]}`;
  const { response, correlationId } = await caseRequest(path, 'POST');
  if (response.status === 401 || response.status === 403) {
    throw new OperationsCaseError('Access to this case action was denied.', correlationId);
  }
  if (response.status === 409) {
    throw new OperationsCaseError('The case changed or the evidence is insufficient. Check the refreshed case before retrying.', correlationId);
  }
  if (response.status !== 200 && response.status !== 202) {
    throw new OperationsCaseError('Matching could not confirm this action. Refresh case evidence for the current status.', correlationId);
  }
  let data: unknown;
  try { data = parseLosslessJson(await response.text()); }
  catch { throw new OperationsCaseError('Matching returned an unreadable result. Refresh case evidence.', correlationId); }
  return receipt(item, action, response.status, data, correlationId);
}
