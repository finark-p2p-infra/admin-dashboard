import { parseErrorBody, safeMessage, safeReference, uniqueFields } from '../../../shared/http/apiErrors';
import { amountHint, decimalUnits, isCurrencyScale, matchAmountUnits, sameStoredAmount, validIncludedAmounts, type MinorUnits } from '../../../shared/utils/matchAmount';
import { parseLosslessJson } from '../../fees/api/feesApi';
import { isDecimal, isObject, uuid, validExchangeOutcome, validPricing, validRecovery, type ExchangeOutcome, type RecoveryOutcome } from './exchangeOutcome';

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
  quotedTerms?: ExchangeOutcome['quotedTerms'];
  legs: Array<{ offerId: string; rate: string; sourceAmount: string; targetAmount: string; customerFee: CustomerFee; instruction?: string }>;
}
export interface ExchangeResult extends ExchangeOutcome {
  batchId: string; status: string; sourceCurrency: string; targetCurrency: string;
  requestedAmount: string; allocatedAmount: string; remainingAmount: string;
  legs: Array<{ matchId: string; offerId: string; creatorUserId?: string; matchedAmount: string;
    counterAmount: string; rate: string; status: string; transactionId: string | null;
    resolution?: RecoveryOutcome | null; recoveryOutcome?: RecoveryOutcome | null }>;
}
export type Allocation = { offerId: string } & ({ sendAmount: string } | { receiveAmount: string } | { useRemainingBudget: true });
export interface ExchangeQuoteInput { offerIds: string[]; sourceCurrency: string; targetCurrency: string; sourceAmount: string; selections?: Allocation[] }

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
    if (response.ok && !uniqueFields(raw)) throw new Error('Duplicate response field');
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
/** Editing any amount revokes rounding consent. Freeze the previous budget row at its last quoted receipt. */
export function editAllocation(rows: Allocation[], edit: Allocation, quote?: ExchangeQuote | null): Allocation[] {
  return rows.map(row => {
    if (row.offerId === edit.offerId) return edit;
    if (!('useRemainingBudget' in row)) return row;
    return { offerId: row.offerId, receiveAmount: quote?.legs.find(leg => leg.offerId === row.offerId)?.targetAmount ?? '' };
  });
}

/** Verify every gross allocation against the matcher’s own receipt and the total authorized debit. */
function matchesSelections(quote: ExchangeQuote, rows: Allocation[]): boolean {
  const terms = quote.quotedTerms;
  if (!isObject(terms) || terms.quoteId !== quote.quoteId || terms.sourceCurrency !== quote.sourceCurrency
      || terms.targetCurrency !== quote.targetCurrency || typeof terms.roundingEnabled !== 'boolean'
      || typeof terms.reason !== 'string' || !sameStoredAmount(quote.sourceAmount, terms.principal)
      || quote.legs.reduce((sum, leg) => sum + (decimalUnits(leg.customerFee.netReceiveAmount, 4, 15) ?? 0n), 0n)
         !== decimalUnits(terms.netReceipt, 4, 15)
      || !validIncludedAmounts(terms.totalDebit, terms.proposedCharge, terms.principal)
      || !validIncludedAmounts(quote.requestedSourceAmount, terms.unspentSourceAmount, terms.totalDebit)
      || !validIncludedAmounts(quote.requestedSourceAmount, quote.unallocatedSourceAmount, quote.sourceAmount)
      || rows.length !== quote.legs.length) return false;
  if (!sameStoredAmount('0', terms.proposedCharge) && (!terms.roundingEnabled || terms.reason !== 'ELIGIBLE'
      || !rows.some(row => 'useRemainingBudget' in row) || !sameStoredAmount('0', terms.unspentSourceAmount))) return false;
  for (const key of ['sourceAmount', 'targetAmount'] as const) {
    if (quote.legs.reduce((sum, leg) => sum + (decimalUnits(leg[key], 4, 15) ?? 0n), 0n)
        !== decimalUnits(quote[key], 4, 15)) return false;
  }
  return rows.every((row, index) => {
    const leg = quote.legs[index];
    if (row.offerId !== leg.offerId || matchAmountUnits(leg.targetAmount, 4) === null || matchAmountUnits(leg.sourceAmount, 4) === null) return false;
    if ('sendAmount' in row) return leg.instruction === 'SEND' && sameStoredAmount(row.sendAmount, leg.sourceAmount);
    if ('receiveAmount' in row) return leg.instruction === 'RECEIVE' && sameStoredAmount(row.receiveAmount, leg.targetAmount);
    return leg.instruction === 'USE_REMAINING_BUDGET';
  });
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
  const { selections, offerIds } = input;
  if (selections && (selections.length !== offerIds.length || selections.filter(s => 'useRemainingBudget' in s).length > 1
    || selections.some((row, i) => row.offerId !== offerIds[i] || Object.keys(row).length !== 2
      || ('sendAmount' in row ? matchAmountUnits(row.sendAmount, minorUnits[source]) === null
        : 'receiveAmount' in row ? matchAmountUnits(row.receiveAmount, minorUnits[target]) === null
        : row.useRemainingBudget !== true)))) throw new ExchangeApiError('Enter an amount for each offer or use the remaining budget on one row.');
  const { body: value, reference } = await request('/api/v1/exchanges/quote', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-ID': userId },
    body: JSON.stringify({ ...(selections ? { selections } : { offerIds }), sourceAmount: input.sourceAmount, sourceCurrency: source, targetCurrency: target }) });
  if (!isObject(value) || typeof value.quoteId !== 'string' || !uuid.test(value.quoteId)
      || value.sourceCurrency !== source || value.targetCurrency !== target
      || !sameStoredAmount(input.sourceAmount, value.requestedSourceAmount)
      || !['requestedSourceAmount', 'sourceAmount', 'targetAmount', 'unallocatedSourceAmount'].every((k) => isDecimal(value[k]))
      || typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))
      || typeof value.partialCompletionPossible !== 'boolean' || !Array.isArray(value.legs) || !value.legs.length
      || value.legs.length > input.offerIds.length || !value.legs.every((leg) => isObject(leg)
        && typeof leg.offerId === 'string' && input.offerIds.includes(leg.offerId)
        && isDecimal(leg.rate) && isDecimal(leg.sourceAmount) && isDecimal(leg.targetAmount) && validFee(leg.customerFee, userId)
        && leg.customerFee.role === 'MATCHER' && leg.customerFee.deductionSource === 'RECEIVE'
        && leg.customerFee.feeCurrency === target && decimalUnits(leg.customerFee.feeAmount, minorUnits[target], 15) !== null
        && sameStoredAmount(leg.sourceAmount, leg.customerFee.totalSendDebitAmount)
        && validIncludedAmounts(leg.targetAmount, leg.customerFee.feeAmount, leg.customerFee.netReceiveAmount))) {
    throw new ExchangeApiError(`The Matching service returned an invalid quote. Reference ${reference}`);
  }
  const quote = value as unknown as ExchangeQuote;
  if (selections && !matchesSelections(quote, selections)) {
    throw new ExchangeApiError(`Matching could not verify full-amount terms. Reference ${reference}`);
  }
  return quote;
}
/** Priced customer receipts omit maker IDs. Require the saved quote and matching payment evidence instead. */
function parseResult({ body: value, reference }: { body: unknown; reference: string }, expectedId?: string, quoteId?: string): ExchangeResult {
  const terms = isObject(value) && isObject(value.quotedTerms) ? value.quotedTerms : null;
  if (!isObject(value) || typeof value.batchId !== 'string' || !uuid.test(value.batchId) || (expectedId && expectedId !== value.batchId)
      || typeof value.status !== 'string' || typeof value.sourceCurrency !== 'string' || typeof value.targetCurrency !== 'string'
      || !['requestedAmount', 'allocatedAmount', 'remainingAmount'].every((key) => isDecimal(value[key]))
      || !validExchangeOutcome(value, true) || !validPricing(value, quoteId ?? terms?.quoteId)
      || !Array.isArray(value.legs) || !value.legs.every((leg) => isObject(leg) && validRecovery(leg)
        && typeof leg.matchId === 'string' && uuid.test(leg.matchId) && typeof leg.offerId === 'string' && uuid.test(leg.offerId)
        && (terms ? leg.creatorUserId === undefined : typeof leg.creatorUserId === 'string' && uuid.test(leg.creatorUserId))
        && typeof leg.status === 'string'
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
    'Idempotency-Key': key }, body: JSON.stringify({ quoteId }) }, { quoteId, key }), batchId, quoteId);
}
/** Retrieve an exchange using the same customer identity that confirmed it. */
export async function getExchange(userId: string, exchangeId: string): Promise<ExchangeResult> {
  validUser(userId);
  if (!uuid.test(exchangeId)) throw new ExchangeApiError('A valid exchange ID is required.', 400, 'INVALID_EXCHANGE');
  return parseResult(await request(`/api/v1/exchanges/${exchangeId}`, { headers: { 'X-User-ID': userId } }), exchangeId);
}
