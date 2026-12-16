import { parseErrorBody, safeMessage, safeReference, uniqueFields } from '../../../shared/http/apiErrors';
import { amountHint, isCurrencyScale, matchAmountUnits, sameStoredAmount, type MinorUnits } from '../../../shared/utils/matchAmount';
import { parseLosslessJson } from '../../fees/api/feesApi';
import { isDecimal, isObject, uuid, validExchangeOutcome, validRecovery, type ExchangeOutcome, type RecoveryOutcome } from './exchangeOutcome';

/** Financial values are strings so JSON decoding does not round service decimals. */
export interface CustomerFee {
  role: string; userId: string; feeAmount: string; feeCurrency: string; deductionSource: string;
  feeCalculationId: string | null; feeConfigId: string | null; feeConfigVersion: string | null;
  totalSendDebitAmount: string; netReceiveAmount: string;
}
export interface ExchangeQuote {
  quoteId: string; sourceCurrency: string; targetCurrency: string; requestedSourceAmount: string;
  sourceAmount: string; targetAmount: string; unallocatedSourceAmount: string; expiresAt: string;
  partialCompletionPossible: boolean;
  legs: Array<{ offerId: string; rate: string; sourceAmount: string; targetAmount: string; customerFee: CustomerFee }>;
}
export interface ExchangeResult extends ExchangeOutcome {
  batchId: string; status: string; sourceCurrency: string; targetCurrency: string;
  requestedAmount: string; allocatedAmount: string; remainingAmount: string;
  legs: Array<{ matchId: string; offerId: string; creatorUserId: string; matchedAmount: string;
    counterAmount: string; rate: string; status: string; transactionId: string | null;
    resolution?: RecoveryOutcome | null; recoveryOutcome?: RecoveryOutcome | null }>;
}
export interface ExchangeQuoteInput { offerIds: string[]; sourceCurrency: string; targetCurrency: string; sourceAmount: string }

/** Carries service error details and whether the outcome of a write may be unknown. */
export class ExchangeApiError extends Error {
  /** Retain HTTP status and service code for recovery and display. */
  constructor(message: string, public status?: number, public code?: string) { super(message); }
}

/** Matching explicitly declined this attempt before accepting an exchange. */
export class ReceivingWalletRefusal extends ExchangeApiError {
  /** Keep the trace separate so that a refused replay never implies the original request failed. */
  constructor(reason: string, status: number, code: string, public reference: string) {
    super(`${reason} Matching declined this request. Reference ${reference}`, status, code);
  }
}

/** Matching checked the original key and confirmed the expired quote was never accepted. */
export class UnusedQuoteExpiry extends ExchangeApiError {
  /** Preserve the safe trace for a storage conflict without presenting expiry as the final outcome. */
  constructor(public reference: string) {
    super(`This quote expired before confirmation. Request a new quote. Reference ${reference}`, 409, 'QUOTE_EXPIRED_UNUSED');
  }
}

/** Reject alternate codes, batch evidence and malformed metadata before trusting a Matching refusal. */
function matchesRefusal(status: number, body: Record<string, unknown>, context: string[]): boolean {
  const fields = ['timestamp', 'error', 'message', 'errorCode', ...context];
  return body.status === status && Object.entries(body).every(([field, value]) =>
    field === 'status' || (fields.includes(field) && (typeof value === 'string' || (field === 'offerId' && value === null))));
}

/** Only an explicit unused expiry for this quote can resolve a previously uncertain confirmation. */
function isUnusedExpiry(status: number, body: Record<string, unknown>, quoteId: string): boolean {
  return status === 409 && body.errorCode === 'QUOTE_EXPIRED_UNUSED' && matchesRefusal(status, body, ['quoteId'])
    && typeof body.quoteId === 'string' && body.quoteId.toLowerCase() === quoteId.toLowerCase();
}

/** Only Matching's complete, consistent refusal can rule out acceptance. Never display provider details. */
function receivingWalletError(status: number, body: Record<string, unknown>, reference: string, retryKey?: string): ExchangeApiError {
  const { currency, offerId, errorCode } = body;
  const ineligible = status === 422 && errorCode === 'RECEIVING_WALLET_INELIGIBLE';
  const unverified = status === 503 && errorCode === 'RECEIVING_WALLET_UNVERIFIED';
  if ((!ineligible && !unverified) || !matchesRefusal(status, body, ['currency', 'offerId'])
      || typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)
      || (offerId != null && (typeof offerId !== 'string' || !uuid.test(offerId) || offerId.toLowerCase() === retryKey?.toLowerCase()))) {
    return new ExchangeApiError(`Matching returned an invalid wallet check. Reference ${reference}`);
  }
  const receiver = offerId ? `Offer ${offerId}` : 'The selected customer';
  const reason = ineligible
    ? `${receiver} needs an active ${currency} receiving wallet.`
    : `Matching could not verify the ${currency} receiving wallet for ${receiver.toLowerCase()}.`;
  return new ReceivingWalletRefusal(reason, status, errorCode, reference);
}

/** Give each attempt a trace and preserve exact decimals. Only a confirmation can prove its quote expired unused. */
async function request(path: string, init: RequestInit, confirmation?: { quoteId: string; key: string }) {
  const requestId = crypto.randomUUID();
  const header = 'X-Correlation-ID';
  let response: Response;
  try { response = await fetch(path, { ...init, headers: { ...init.headers, [header]: requestId } }); }
  catch {
    console.warn('Matching request did not return a response', { correlationId: requestId });
    throw new ExchangeApiError(`The Matching service could not be reached. Reference ${requestId}`);
  }
  // Matching uses UUID traces. Preserve the request UUID if another service supplied a different format.
  const trace = safeReference(response, requestId, confirmation?.key);
  const reference = uuid.test(trace) ? trace : requestId;
  let body: unknown;
  try {
    const raw = await response.text();
    body = response.ok ? parseLosslessJson(raw) : parseErrorBody(raw);
    if (response.ok && confirmation && !uniqueFields(raw)) throw new Error('Duplicate confirmation field');
  }
  catch { throw new ExchangeApiError(`Matching returned an unreadable response. Reference ${reference}`); }
  if (!response.ok) {
    const error = isObject(body) ? body : {};
    if (confirmation && isUnusedExpiry(response.status, error, confirmation.quoteId)) {
      throw new UnusedQuoteExpiry(reference);
    }
    if (init.method === 'POST' && typeof error.errorCode === 'string' && error.errorCode.startsWith('RECEIVING_WALLET_')) {
      throw receivingWalletError(response.status, error, reference, confirmation?.key);
    }
    const message = confirmation ? `The request returned HTTP ${response.status}.`
      : safeMessage(body, response.status, 'The Matching service could not complete the request.');
    throw new ExchangeApiError(`${message} Reference ${reference}`, response.status);
  }
  // A pending acknowledgement cannot prove final settlement, even if the body contains a terminal status.
  const expected = confirmation ? (isObject(body) && body.status === 'PENDING' ? 202 : 201) : 200;
  if (response.status !== expected) {
    throw new ExchangeApiError(`Matching returned an unexpected status. Reference ${reference}`);
  }
  return { body, reference };
}
/** HTTP status alone never proves a confirmation was refused. Retain its key for explicit replay. */
export function uncertainExchangeOutcome(error: unknown): boolean {
  return !(error instanceof ReceivingWalletRefusal || error instanceof UnusedQuoteExpiry);
}
/** Validate the user header before a request is sent. */
function validUser(userId: string): void {
  if (!uuid.test(userId)) throw new ExchangeApiError('Select a valid user.', 400, 'USER_IDENTITY_NOT_CONFIGURED');
}
/** Validate a response fee belongs to the customer and contains complete monetary details. */
function validFee(value: unknown, userId: string): value is CustomerFee {
  if (!isObject(value)) return false;
  return value.userId === userId && typeof value.role === 'string' && isDecimal(value.feeAmount)
    && typeof value.feeCurrency === 'string' && typeof value.deductionSource === 'string'
    && (value.feeCalculationId === null || typeof value.feeCalculationId === 'string')
    && (value.feeConfigId === null || typeof value.feeConfigId === 'string')
    && (value.feeConfigVersion === null || (typeof value.feeConfigVersion === 'string' && /^\d+$/.test(value.feeConfigVersion)))
    && isDecimal(value.totalSendDebitAmount) && isDecimal(value.netReceiveAmount);
}
/**
 * Validate the ordered selection and exact new budget against Wallet metadata. Only the original
 * budget must match that scale. Matching may return legs and remainders from historical offers.
 */
export async function quoteExchange(userId: string, input: ExchangeQuoteInput, minorUnits: MinorUnits): Promise<ExchangeQuote> {
  validUser(userId);
  const source = input.sourceCurrency.toUpperCase(), target = input.targetCurrency.toUpperCase();
  if (!Array.isArray(input.offerIds) || input.offerIds.length < 1 || input.offerIds.length > 20
      || input.offerIds.some((id) => !uuid.test(id)) || new Set(input.offerIds).size !== input.offerIds.length
      || !/^[A-Z]{3}$/.test(source) || !/^[A-Z]{3}$/.test(target) || source === target
      || !isCurrencyScale(minorUnits?.[target])) {
    throw new ExchangeApiError('Select offers and two different supported currencies.', 400, 'INVALID_QUOTE');
  }
  if (matchAmountUnits(input.sourceAmount, minorUnits[source]) === null) {
    throw new ExchangeApiError(amountHint(source, minorUnits[source]), 400, 'INVALID_QUOTE');
  }
  const { body: value, reference } = await request('/api/v1/exchanges/quote', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-ID': userId },
    body: JSON.stringify({ ...input, sourceCurrency: source, targetCurrency: target }) });
  if (!isObject(value) || typeof value.quoteId !== 'string' || !uuid.test(value.quoteId)
      || value.sourceCurrency !== source || value.targetCurrency !== target
      || !sameStoredAmount(input.sourceAmount, value.requestedSourceAmount)
      || !['requestedSourceAmount', 'sourceAmount', 'targetAmount', 'unallocatedSourceAmount'].every((k) => isDecimal(value[k]))
      || typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))
      || typeof value.partialCompletionPossible !== 'boolean' || !Array.isArray(value.legs) || !value.legs.length
      || value.legs.length > input.offerIds.length || !value.legs.every((leg) => isObject(leg)
        && typeof leg.offerId === 'string' && input.offerIds.includes(leg.offerId)
        && isDecimal(leg.rate) && isDecimal(leg.sourceAmount) && isDecimal(leg.targetAmount) && validFee(leg.customerFee, userId))) {
    throw new ExchangeApiError(`The Matching service returned an invalid quote. Reference ${reference}`);
  }
  return value as unknown as ExchangeQuote;
}
/** Validate a quoted exchange and any current outcome before display or replay. A malformed reply stays uncertain. */
function parseResult({ body: value, reference }: { body: unknown; reference: string }, expectedId?: string): ExchangeResult {
  if (!isObject(value) || typeof value.batchId !== 'string' || !uuid.test(value.batchId) || (expectedId && expectedId !== value.batchId)
      || typeof value.status !== 'string' || typeof value.sourceCurrency !== 'string' || typeof value.targetCurrency !== 'string'
      || !['requestedAmount', 'allocatedAmount', 'remainingAmount'].every((key) => isDecimal(value[key]))
      || !validExchangeOutcome(value, true)
      || !Array.isArray(value.legs) || !value.legs.every((leg) => isObject(leg) && validRecovery(leg)
        && typeof leg.matchId === 'string' && uuid.test(leg.matchId) && typeof leg.offerId === 'string' && uuid.test(leg.offerId)
        && typeof leg.creatorUserId === 'string' && uuid.test(leg.creatorUserId) && typeof leg.status === 'string'
        && (leg.transactionId === null || (typeof leg.transactionId === 'string' && uuid.test(leg.transactionId)))
        && isDecimal(leg.matchedAmount) && isDecimal(leg.counterAmount) && isDecimal(leg.rate))) {
    throw new ExchangeApiError(`The Matching service returned an invalid exchange. Reference ${reference}`);
  }
  return value as unknown as ExchangeResult;
}
/** Confirm a quote once. Use its original key for an explicit replay and validate any batch already recorded for this key. */
export async function confirmExchange(userId: string, key: string, quoteId: string, batchId?: string): Promise<ExchangeResult> {
  validUser(userId);
  if (!key.trim() || !uuid.test(quoteId)) throw new ExchangeApiError('A valid quote and idempotency key are required.', 400, 'INVALID_CONFIRMATION');
  return parseResult(await request('/api/v1/exchanges', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-ID': userId,
    'Idempotency-Key': key }, body: JSON.stringify({ quoteId }) }, { quoteId, key }), batchId);
}
/** Retrieve an exchange using the same customer identity that confirmed it. */
export async function getExchange(userId: string, exchangeId: string): Promise<ExchangeResult> {
  validUser(userId);
  if (!uuid.test(exchangeId)) throw new ExchangeApiError('A valid exchange ID is required.', 400, 'INVALID_EXCHANGE');
  return parseResult(await request(`/api/v1/exchanges/${exchangeId}`, { headers: { 'X-User-ID': userId } }), exchangeId);
}
