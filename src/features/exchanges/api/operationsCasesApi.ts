import { parseLosslessJson } from '../../fees/api/feesApi';

export type SettlementOutcome = 'UNKNOWN' | 'FENCED' | 'SETTLED';
export type CaseRecoveryStatus = 'OFFER_PENDING' | 'WALLET_PENDING' | 'COMPLETED';

export interface OperationsExchangeCaseFilters {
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
  transactionId: string;
  status: CaseRecoveryStatus;
  offerOutcome: 'CAPACITY_RESTORED' | 'INACTIVE_CLAIM_ACKNOWLEDGED' | 'ALREADY_RELEASED' | null;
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
  actions: { canInvestigate: boolean; canRecover: boolean };
  audit: OperationsCasePage<OperationsCaseAuditEntry>;
}

const casesPath = '/internal/matching/operations/exchange-cases';
const invalidResponse = 'Matching returned invalid exchange case data.';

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

/** Check the durable operation and show a released amount only when Matching confirms completion. */
function recovery(value: unknown): value is OperationsCaseRecovery {
  return record(value)
    && ['recoveryId', 'batchId', 'matchId', 'transactionId'].every(key => isOperationsCaseId(value[key]))
    && recoveryStatus(value.status) && currency(value.currency) && nullable(value.reason, code)
    && (value.status === 'COMPLETED' ? amount(value.releasedAmount) : value.releasedAmount === null)
    && (value.offerOutcome === null || ['CAPACITY_RESTORED', 'INACTIVE_CLAIM_ACKNOWLEDGED', 'ALREADY_RELEASED']
      .some(effect => effect === value.offerOutcome))
    && nullable(value.initiatedBy, isOperationsCaseId)
    && (value.initiatedRole === 'CUSTOMER' || value.initiatedRole === 'OPERATIONS')
    && timestamp(value.createdAt) && timestamp(value.updatedAt);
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
  if (value.recovery !== null && (!recovery(value.recovery) || value.recovery.batchId !== owner.batchId
      || value.recovery.matchId !== owner.matchId || value.recovery.transactionId !== value.transactionId
      || value.recovery.currency !== owner.sourceCurrency)) throw new Error(invalidResponse);
  if (value.eligibleForRecovery && value.settlementOutcome !== 'FENCED') throw new Error(invalidResponse);
  return value as unknown as OperationsExchangeCase['evidence'];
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

/** Read a private Matching case route and surface safe errors without exposing service payloads. */
async function readCase(path: string, detail: boolean, signal?: AbortSignal): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(path, {
      method: 'GET', credentials: 'same-origin', redirect: 'error', cache: 'no-store',
      headers: { Accept: 'application/json' }, signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new Error('Unable to reach Matching for exchange case review.');
  }
  if (response.status === 401 || response.status === 403) throw new Error('Access to exchange cases was denied.');
  if (response.status === 404 && detail) throw new Error('No exchange case was found for that match ID.');
  if (response.status === 404 || response.status === 503) throw new Error('Exchange cases are unavailable. Check the case reader configuration.');
  if (!response.ok) throw new Error(`Unable to load exchange cases (HTTP ${response.status}).`);
  try { return parseLosslessJson(await response.text()); }
  catch (error) {
    if (signal?.aborted) throw error;
    throw new Error(invalidResponse);
  }
}

/** Search the unresolved case queue using the service's exact batch and transaction filters. */
export async function searchOperationsExchangeCases(filters: OperationsExchangeCaseFilters = {},
  signal?: AbortSignal): Promise<OperationsCasePage<OperationsExchangeCaseSummary>> {
  const page = filters.page ?? 0;
  const size = filters.size ?? 25;
  validatePage(page, size);
  const query = new URLSearchParams({ page: String(page), size: String(size) });
  for (const [key, id, label] of [
    ['batchId', filters.batchId, 'batch ID'],
    ['transactionId', filters.transactionId, 'Settlement transaction ID'],
  ] as const) {
    if (id === undefined) continue;
    if (!isOperationsCaseId(id)) throw new Error(`Enter a valid ${label}.`);
    query.set(key, id.toLowerCase());
  }
  return casePage(await readCase(`${casesPath}?${query}`, false, signal), page, size, summary);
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
  const value = await readCase(`${casesPath}/${id}?${query}`, true, signal);
  if (!record(value) || !record(value.actions) || typeof value.actions.canInvestigate !== 'boolean'
      || typeof value.actions.canRecover !== 'boolean') throw new Error(invalidResponse);
  const current = summary(value.summary);
  if (current.matchId !== id) throw new Error(invalidResponse);
  const evidence = legEvidence(value.evidence, current);
  if (value.actions.canRecover && !evidence.eligibleForRecovery) throw new Error(invalidResponse);
  const audit = casePage(value.audit, page, size, auditEntry);
  if (audit.items.some(entry => entry.matchId !== id)) throw new Error(invalidResponse);
  return { summary: current, evidence, actions: { canInvestigate: value.actions.canInvestigate,
    canRecover: value.actions.canRecover }, audit };
}
