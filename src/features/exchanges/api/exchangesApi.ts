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
export interface ExchangeResult {
  batchId: string; status: string; sourceCurrency: string; targetCurrency: string;
  requestedAmount: string; allocatedAmount: string; remainingAmount: string;
  legs: Array<{ matchId: string; offerId: string; creatorUserId: string; matchedAmount: string;
    counterAmount: string; rate: string; status: string; transactionId: string | null }>;
}
export interface ExchangeQuoteInput { offerIds: string[]; sourceCurrency: string; targetCurrency: string; sourceAmount: string }

/** Carries service error details and whether the outcome of a write may be unknown. */
export class ExchangeApiError extends Error {
  /** Retain HTTP status and service code for recovery and display. */
  constructor(message: string, public status?: number, public code?: string) { super(message); }
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const decimal = /^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
/** Identify malformed decimals without converting them to a floating-point number. */
function isDecimal(value: unknown): value is string { return typeof value === 'string' && decimal.test(value); }
/** Check objects before reading untrusted service fields. */
function isObject(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
/** Preserve all JSON number tokens while leaving strings and escapes unchanged. */
function parseLosslessJson(raw: string): unknown {
  let output = '', inString = false, escaped = false;
  for (let i = 0; i < raw.length;) {
    const char = raw[i];
    if (inString) { output += char; if (escaped) escaped = false; else if (char === '\\') escaped = true; else if (char === '"') inString = false; i++; }
    else if (char === '"') { inString = true; output += char; i++; }
    else if (char === '-' || (char >= '0' && char <= '9')) {
      const token = raw.slice(i).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
      if (!token) throw new Error('Invalid JSON number');
      output += `"${token[0]}"`; i += token[0].length;
    } else { output += char; i++; }
  }
  return JSON.parse(output) as unknown;
}
/** Send an exchange request and preserve response precision and error details. */
async function request(path: string, init: RequestInit): Promise<unknown> {
  let response: Response;
  try { response = await fetch(path, init); } catch { throw new ExchangeApiError('The Matching service could not be reached. The request outcome may be unknown.'); }
  let body: unknown;
  try { body = parseLosslessJson(await response.text()); }
  catch { throw new ExchangeApiError(response.ok ? 'The Matching service returned an unreadable response. The request outcome may be unknown.' : `Matching service request failed (${response.status}).`, response.ok ? undefined : response.status); }
  if (!response.ok) {
    const error = isObject(body) ? body : {};
    throw new ExchangeApiError(typeof error.message === 'string' ? error.message : `Matching service request failed (${response.status}).`, response.status,
      typeof error.errorCode === 'string' ? error.errorCode : typeof error.code === 'string' ? error.code : undefined);
  }
  return body;
}
/** A confirmation should be replayed with its original key when its outcome is uncertain. */
export function uncertainExchangeOutcome(error: unknown): boolean {
  if (error instanceof ExchangeApiError && error.code === 'USER_IDENTITY_NOT_CONFIGURED') return false;
  return !(error instanceof ExchangeApiError) || error.status === undefined || error.status >= 500 || [408, 409, 429].includes(error.status);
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
/** Request an expiring, non-reserving quote for the selected user's ordered offers. */
export async function quoteExchange(userId: string, input: ExchangeQuoteInput): Promise<ExchangeQuote> {
  validUser(userId);
  const source = input.sourceCurrency.toUpperCase(), target = input.targetCurrency.toUpperCase();
  if (!Array.isArray(input.offerIds) || input.offerIds.length < 1 || input.offerIds.length > 20
      || input.offerIds.some((id) => !uuid.test(id)) || new Set(input.offerIds).size !== input.offerIds.length
      || !/^[A-Z]{3}$/.test(source) || !/^[A-Z]{3}$/.test(target) || source === target
      || !/^\d{1,15}(?:\.\d{1,4})?$/.test(input.sourceAmount) || !/[1-9]/.test(input.sourceAmount)) {
    throw new ExchangeApiError('Select offers and provide a valid amount and currency pair.', 400, 'INVALID_QUOTE');
  }
  const value = await request('/api/v1/exchanges/quote', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-ID': userId },
    body: JSON.stringify({ ...input, sourceCurrency: source, targetCurrency: target }) });
  if (!isObject(value) || typeof value.quoteId !== 'string' || !uuid.test(value.quoteId)
      || value.sourceCurrency !== source || value.targetCurrency !== target
      || !['requestedSourceAmount', 'sourceAmount', 'targetAmount', 'unallocatedSourceAmount'].every((k) => isDecimal(value[k]))
      || typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))
      || typeof value.partialCompletionPossible !== 'boolean' || !Array.isArray(value.legs) || !value.legs.length
      || value.legs.length > input.offerIds.length || !value.legs.every((leg) => isObject(leg)
        && typeof leg.offerId === 'string' && input.offerIds.includes(leg.offerId)
        && isDecimal(leg.rate) && isDecimal(leg.sourceAmount) && isDecimal(leg.targetAmount) && validFee(leg.customerFee, userId))) {
    throw new ExchangeApiError('The Matching service returned an invalid quote.');
  }
  return value as unknown as ExchangeQuote;
}
/** Validate a durable exchange result before it is shown or used for recovery. */
function parseResult(value: unknown, expectedId?: string): ExchangeResult {
  if (!isObject(value) || typeof value.batchId !== 'string' || !uuid.test(value.batchId) || (expectedId && expectedId !== value.batchId)
      || typeof value.status !== 'string' || typeof value.sourceCurrency !== 'string' || typeof value.targetCurrency !== 'string'
      || !['requestedAmount', 'allocatedAmount', 'remainingAmount'].every((key) => isDecimal(value[key]))
      || !Array.isArray(value.legs) || !value.legs.every((leg) => isObject(leg)
        && typeof leg.matchId === 'string' && uuid.test(leg.matchId) && typeof leg.offerId === 'string' && uuid.test(leg.offerId)
        && typeof leg.creatorUserId === 'string' && uuid.test(leg.creatorUserId) && typeof leg.status === 'string'
        && (leg.transactionId === null || (typeof leg.transactionId === 'string' && uuid.test(leg.transactionId)))
        && isDecimal(leg.matchedAmount) && isDecimal(leg.counterAmount) && isDecimal(leg.rate))) {
    throw new ExchangeApiError('The Matching service returned an invalid exchange. The request outcome may be unknown.');
  }
  return value as unknown as ExchangeResult;
}
/** Confirm a quote. Retry uncertain outcomes with the same key, user and quote ID. */
export async function confirmExchange(userId: string, key: string, quoteId: string): Promise<ExchangeResult> {
  validUser(userId);
  if (!key.trim() || !uuid.test(quoteId)) throw new ExchangeApiError('A valid quote and idempotency key are required.', 400, 'INVALID_CONFIRMATION');
  return parseResult(await request('/api/v1/exchanges', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-ID': userId,
    'Idempotency-Key': key }, body: JSON.stringify({ quoteId }) }));
}
/** Retrieve an exchange using the same customer identity that confirmed it. */
export async function getExchange(userId: string, exchangeId: string): Promise<ExchangeResult> {
  validUser(userId);
  if (!uuid.test(exchangeId)) throw new ExchangeApiError('A valid exchange ID is required.', 400, 'INVALID_EXCHANGE');
  return parseResult(await request(`/api/v1/exchanges/${exchangeId}`, { headers: { 'X-User-ID': userId } }), exchangeId);
}
