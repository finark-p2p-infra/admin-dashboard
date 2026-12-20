import { parseFinancialEvidence, parseLosslessJson } from '../../fees/api/feesApi';
import { apiRequest, DashboardApiError, isSafeReference } from '../../../shared/http/apiErrors';
import { amountHint, decimalUnits, isCurrencyScale, matchAmountUnits, sameStoredAmount, validIncludedAmounts, type MinorUnits } from '../../../shared/utils/matchAmount';
import { creatorExample, validateOfferAmounts, type OfferAmounts } from '../offerAmounts';

export type OfferStatus = 'OPEN' | 'PARTIALLY_FILLED' | 'FULLY_FILLED' | 'EXPIRED' | 'CANCELLED';

/** Decimal values are retained as strings to avoid losing financial precision in JavaScript. */
export interface Offer {
  offerId: string; userId: string; fromCurrency: string; toCurrency: string;
  totalAmount: string; filledAmount: string; remainingAmount: string; rate: string;
  minMatchAmount: string | null; maxMatchAmount: string | null; expectedReceiveAmount?: string | null;
  status: OfferStatus; expiresAt: string | null; createdAt: string;
}

export interface OfferPage { content: Offer[]; page: number; size: number; totalElements: number; totalPages: number }
/** Matching's aggregate in the offer's source currency, independent of paged completed history. */
export interface OfferCapacity {
  offerId: string; currency: string; status: OfferStatus;
  claimedAmount: string; settledAmount: string; pendingAmount: string; remainingAmount: string; availableAmount: string;
}
/** Completed match amounts from the matcher's perspective, retained as exact decimal strings. */
export interface OfferMatch {
  matchId: string; offerId: string; matcherUserId: string;
  counterAmount: string; matchedAmount: string; matchedAt: string;
}
export interface OfferMatchPage {
  content: OfferMatch[]; page: number; size: number; totalElements: number; totalPages: number;
  first: boolean; last: boolean;
}
/** One indicative marketplace offer. Amounts are in the maker's fromCurrency. */
export interface MarketplaceOffer {
  offerId: string; fromCurrency: string; toCurrency: string; remainingAmount: string;
  rate: string; status: 'OPEN' | 'PARTIALLY_FILLED'; expiresAt: string | null;
}
/** Exact last-row ordering fields returned by the live marketplace cursor. */
export interface MarketplaceCursor { rate: string; createdAt: string; offerId: string }
export interface MarketplacePage { content: MarketplaceOffer[]; nextCursor: MarketplaceCursor | null }
export interface MarketplaceSearch {
  userId: string; sourceCurrency: string; targetCurrency: string; sendAmount: string;
  allowPartial?: boolean; size?: number; cursor?: MarketplaceCursor;
}
export interface CreateOfferPayload {
  fromCurrency: string; toCurrency: string; amount: string; expectedReceiveAmount: string;
  minMatchAmount: string | null; maxMatchAmount: string | null;
  expiresAt?: string | null; autoExpire?: boolean; creatorFeeConfigId?: string;
}
export interface CancelOfferResponse {
  offerId: string; adminId: string; status: 'CANCELLED'; releasedAmount: string; reason: string; cancelledAt: string;
}

/** Authoritative inactive-offer accounting, in the maker's source currency. */
export interface InactiveOfferFunds {
  offerId: string;
  userId: string;
  currency: string;
  offerStatus: 'CANCELLED' | 'EXPIRED' | 'FULLY_FILLED';
  remainingUnmatchedAmount: string;
  recoverableAmount: string;
  confirmedRecoveredAmount: string;
  unavailableClaimedAmount: string;
  pendingRecoveryId: string | null;
  requiresReview: boolean;
  canAttemptRecovery: boolean;
}

/** Original, immutable financial terms and current status of an Offer recovery. */
export interface OfferFundRecovery {
  recoveryId: string;
  offerId: string;
  currency: string;
  amount: string;
  status: 'PENDING' | 'CONFIRMED' | 'NO_FUNDS' | 'FAILED';
  createdAt: string;
  confirmedAt: string | null;
  failureReference: string | null;
  correlationId?: string;
}

type RecoveryOffer = Pick<Offer, 'offerId' | 'userId' | 'fromCurrency'>;
type OfferHttpResponse = { body: unknown; status: number; correlationId?: string };
const correlationHeader = 'X-Correlation-Id';

export class OfferApiError extends DashboardApiError {}

/** Keep exact financial tokens and trace every response without displaying untrusted diagnostics. */
async function request(url: string, init?: RequestInit): Promise<unknown> {
  return (await apiRequest(url, { service: 'Offer', init, error: OfferApiError, parse: parseLosslessJson, expectedStatus: 200 })).body;
}

/** Classify a write response that may require reconciliation before any new request. */
export function uncertainOutcome(error: unknown): boolean {
  if (error instanceof OfferApiError && !error.ambiguous && ((error.status === 503 && error.code === 'ADMIN_IDENTITY_NOT_CONFIGURED')
      || (error.status === 400 && error.code === 'USER_IDENTITY_NOT_CONFIGURED'))) return false;
  // A cancellation replay may return 409 even though the first request succeeded.
  return !(error instanceof OfferApiError) || error.ambiguous || error.status === 404 || error.status === undefined || error.status >= 500
    || error.status === 408 || error.status === 409 || error.status === 429;
}

/** Identify Offer's definitive pre-dispatch rejections for a recovery start request. */
export function recoveryStartRejected(error: unknown): boolean {
  return error instanceof OfferApiError
    && ((error.status === 409 && error.code === 'OFFER_RECOVERY_REVIEW_REQUIRED')
      || (error.status === 503 && error.code === 'OFFER_RECOVERY_CHECK_UNAVAILABLE'));
}

const offerStatuses: OfferStatus[] = ['OPEN', 'PARTIALLY_FILLED', 'FULLY_FILLED', 'EXPIRED', 'CANCELLED'];
const decimalPattern = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Test a JSON decimal string for positivity without rounding through JavaScript Number. */
export function isPositiveDecimal(value: unknown): value is string {
  if (!isNonnegativeDecimal(value)) return false;
  return /[1-9]/.test(value.split(/[eE]/, 1)[0]);
}

/** Validate a nonnegative monetary value without reading it as a floating-point number. */
export function isNonnegativeDecimal(value: unknown): value is string {
  return typeof value === 'string' && decimalPattern.test(value) && !value.startsWith('-');
}

/** Check a service offset timestamp without changing the original cursor text. */
function isOffsetTimestamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
    && Number.isFinite(Date.parse(value));
}

/** Decode the explicit null that represents an offer without an automatic expiry. */
function isOfferExpiry(value: unknown): value is string | null {
  return value === null || isOffsetTimestamp(value);
}

/** Check the customer's budget against Wallet's active scales and retain the service's exact cursor. */
export async function searchMarketplaceOffers(search: MarketplaceSearch, minorUnits: MinorUnits): Promise<MarketplacePage> {
  const source = search.sourceCurrency.toUpperCase();
  const target = search.targetCurrency.toUpperCase();
  const size = search.size ?? 20;
  if (!uuidPattern.test(search.userId) || !/^[A-Z]{3}$/.test(source) || !/^[A-Z]{3}$/.test(target) || source === target
      || !isCurrencyScale(minorUnits?.[target]) || !Number.isInteger(size) || size < 1 || size > 100
      || (search.allowPartial !== undefined && typeof search.allowPartial !== 'boolean')) {
    throw new OfferApiError('Choose a user and two different supported currencies.', 400, 'INVALID_MARKETPLACE_SEARCH');
  }
  if (matchAmountUnits(search.sendAmount, minorUnits[source]) === null) {
    throw new OfferApiError(amountHint(source, minorUnits[source]), 400, 'INVALID_MARKETPLACE_SEARCH');
  }
  const cursor = search.cursor;
  if (cursor && (!isPositiveDecimal(cursor.rate) || !isOffsetTimestamp(cursor.createdAt)
      || typeof cursor.offerId !== 'string' || !uuidPattern.test(cursor.offerId))) {
    throw new OfferApiError('The marketplace cursor is invalid. Start a new search.', 400, 'INVALID_MARKETPLACE_CURSOR');
  }
  // The service names the pair from the maker's perspective: the customer sends
  // the maker's desired currency and receives the maker's offered currency.
  const query = new URLSearchParams({ fromCurrency: target, toCurrency: source, sendAmount: search.sendAmount,
    allowPartial: String(search.allowPartial ?? true), size: String(size) });
  if (cursor) {
    query.set('afterRate', cursor.rate);
    query.set('afterCreatedAt', cursor.createdAt);
    query.set('afterId', cursor.offerId);
  }
  const value = await request(`/api/v1/offers/marketplace/cursor?${query}`, { headers: { 'X-User-ID': search.userId } });
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new OfferApiError('The Offer service returned an invalid marketplace page.');
  const result = value as Record<string, unknown>;
  if (!Array.isArray(result.content) || result.content.length > size || !('nextCursor' in result))
    throw new OfferApiError('The Offer service returned an invalid marketplace page.');
  const content = result.content.map((entry): MarketplaceOffer => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new OfferApiError('The Offer service returned an invalid marketplace offer.');
    const row = entry as Record<string, unknown>;
    if (typeof row.offerId !== 'string' || !uuidPattern.test(row.offerId) || row.fromCurrency !== target || row.toCurrency !== source
        || !isPositiveDecimal(row.remainingAmount) || !isPositiveDecimal(row.rate) || !isOfferExpiry(row.expiresAt)
        || (row.status !== 'OPEN' && row.status !== 'PARTIALLY_FILLED')) {
      throw new OfferApiError('The Offer service returned an invalid marketplace offer.');
    }
    return row as unknown as MarketplaceOffer;
  });
  let nextCursor: MarketplaceCursor | null = null;
  if (result.nextCursor !== null) {
    if (!result.nextCursor || typeof result.nextCursor !== 'object' || Array.isArray(result.nextCursor))
      throw new OfferApiError('The Offer service returned an invalid marketplace cursor.');
    const next = result.nextCursor as Record<string, unknown>;
    const last = content[content.length - 1];
    if (!last || typeof next.offerId !== 'string' || !uuidPattern.test(next.offerId) || next.offerId !== last.offerId
        || !isPositiveDecimal(next.rate) || !isOffsetTimestamp(next.createdAt)) {
      throw new OfferApiError('The Offer service returned an invalid marketplace cursor.');
    }
    nextCursor = { offerId: next.offerId, rate: next.rate, createdAt: next.createdAt };
  }
  return { content, nextCursor };
}

/** Validate a service offer without inventing an expected receive amount for the v1 admin response. */
function mapOffer(value: unknown): Offer {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new OfferApiError('The Offer service returned an invalid offer.');
  const offer = value as Record<string, unknown>;
  const strings = ['offerId', 'userId', 'fromCurrency', 'toCurrency', 'createdAt'];
  const decimals = ['totalAmount', 'filledAmount', 'remainingAmount', 'rate'];
  const optionalDecimals = ['minMatchAmount', 'maxMatchAmount'];
  if (!strings.every((key) => typeof offer[key] === 'string' && offer[key] !== '') || !isOfferExpiry(offer.expiresAt)
      || !decimals.every((key) => typeof offer[key] === 'string' && decimalPattern.test(offer[key] as string))
      || !optionalDecimals.every((key) => offer[key] === null || (typeof offer[key] === 'string' && decimalPattern.test(offer[key] as string)))
      || (offer.expectedReceiveAmount !== undefined && offer.expectedReceiveAmount !== null
        && (typeof offer.expectedReceiveAmount !== 'string' || !decimalPattern.test(offer.expectedReceiveAmount)))
      || !offerStatuses.includes(offer.status as OfferStatus)) {
    throw new OfferApiError('The Offer service returned an invalid offer.');
  }
  return offer as unknown as Offer;
}

/** Let Offer apply effective status and independent exclusions before counting and paging. */
export async function listOffers(filters: {
  status?: OfferStatus; userId?: string; excludeCancelled?: boolean; excludeExpired?: boolean; page?: number; size?: number;
} = {}): Promise<OfferPage> {
  const query = new URLSearchParams({ page: String(filters.page ?? 0), size: String(filters.size ?? 20) });
  // Stable sorting makes paginated navigation deterministic when timestamps tie.
  query.append('sort', 'createdAt,desc');
  query.append('sort', 'id,asc');
  if (filters.status) query.set('status', filters.status);
  if (filters.userId) query.set('userId', filters.userId);
  if (filters.excludeCancelled) query.set('excludeCancelled', 'true');
  if (filters.excludeExpired) query.set('excludeExpired', 'true');
  const result = await request(`/api/v1/admin/offers?${query}`) as { content?: unknown; page?: unknown; size?: unknown; totalElements?: unknown } | null;
  const raw = [result?.page, result?.size, result?.totalElements];
  const [page, size, totalElements] = raw.map(Number);
  if (!Array.isArray(result?.content) || !raw.every((v) => typeof v === 'string' && /^\d+$/.test(v))
      || ![page, size, totalElements].every(Number.isSafeInteger) || page < 0 || size < 1 || totalElements < 0
      || page !== (filters.page ?? 0) || size !== (filters.size ?? 20)
      || result.content.length > size || result.content.length > totalElements) {
    throw new OfferApiError('The Offer service returned invalid pagination information.');
  }
  return { content: result.content.map(mapOffer), page, size, totalElements, totalPages: Math.ceil(totalElements / size) };
}

/** Validate a completed match for the requested offer before showing its IDs, amounts and timestamp. */
function mapOfferMatch(value: unknown, offerId: string): OfferMatch {
  const match = value as Partial<OfferMatch> | null;
  if (typeof match?.matchId !== 'string' || !uuidPattern.test(match.matchId)
      || typeof match.offerId !== 'string' || match.offerId.toLowerCase() !== offerId.toLowerCase()
      || typeof match.matcherUserId !== 'string' || !uuidPattern.test(match.matcherUserId)
      || !isNonnegativeDecimal(match.counterAmount) || !isNonnegativeDecimal(match.matchedAmount)
      || !isOffsetTimestamp(match.matchedAt)) {
    throw new OfferApiError('Matching returned an invalid offer match.');
  }
  return { matchId: match.matchId, offerId: match.offerId, matcherUserId: match.matcherUserId,
    counterAmount: match.counterAmount, matchedAmount: match.matchedAmount, matchedAt: match.matchedAt };
}

/** Request a completed history page or its independent capacity aggregate through the admin gateway. */
async function readOfferMatchingData(offerId: string, pageQuery?: URLSearchParams): Promise<unknown> {
  if (!uuidPattern.test(offerId)) throw new OfferApiError('Select a valid offer.');
  const resource = pageQuery ? `matches?${pageQuery}` : 'capacity';
  const result = await apiRequest(`/internal/admin/exchanges/offers/${offerId}/${resource}`, {
    service: 'Matching', error: OfferApiError, expectedStatus: 200, parse: parseLosslessJson,
    init: { method: 'GET', credentials: 'same-origin', redirect: 'error', cache: 'no-store', headers: { Accept: 'application/json' } },
  });
  return result.body;
}

/** Compare exact offer amounts across services even when one omits trailing fractional zeros. */
function sameAmount(actual: string, expected: string): boolean {
  if (/[eE]/.test(actual) || /[eE]/.test(expected)) return actual === expected;
  const [whole, fraction = ''] = actual.split('.');
  const [otherWhole, otherFraction = ''] = expected.split('.');
  return whole === otherWhole && fraction.replace(/0+$/, '') === otherFraction.replace(/0+$/, '');
}

/** Reject stale or unrelated summaries. Offer may withhold the full remainder based on either currency. */
export async function getOfferCapacity(offer: Offer): Promise<OfferCapacity> {
  const data = await readOfferMatchingData(offer.offerId) as OfferCapacity | null;
  const active = offer.status === 'OPEN' || offer.status === 'PARTIALLY_FILLED';
  if (!data || data.offerId !== offer.offerId || data.currency !== offer.fromCurrency || !/^[A-Z]{3}$/.test(data.currency)
      || data.status !== offer.status || !offerStatuses.includes(data.status)
      || ![data.claimedAmount, data.settledAmount, data.pendingAmount, data.remainingAmount, data.availableAmount]
        .every(isNonnegativeDecimal)
      || !sameAmount(data.claimedAmount, offer.filledAmount) || !sameAmount(data.remainingAmount, offer.remainingAmount)
      || (isPositiveDecimal(data.availableAmount) && (!active || !sameAmount(data.availableAmount, data.remainingAmount)))) {
    throw new OfferApiError('The capacity snapshot does not match this offer. Refresh the offer.');
  }
  return data;
}

/** Read one page of completed matches for an offer, preserving Matching's ordering and exact decimals. */
export async function listOfferMatches(offerId: string, page = 0): Promise<OfferMatchPage> {
  if (!Number.isSafeInteger(page) || page < 0) throw new OfferApiError('Select a valid offer and match history page.');
  const size = 20;
  const query = new URLSearchParams({ page: String(page), size: String(size) });
  const result = await readOfferMatchingData(offerId, query) as { content?: unknown; page?: unknown; size?: unknown;
    totalElements?: unknown; totalPages?: unknown; first?: unknown; last?: unknown } | null;
  const raw = [result?.page, result?.size, result?.totalElements, result?.totalPages];
  if (!Array.isArray(result?.content) || !raw.every((value) => typeof value === 'string' && /^\d+$/.test(value))
      || typeof result.first !== 'boolean' || typeof result.last !== 'boolean') {
    throw new OfferApiError('Matching returned invalid match history pagination.');
  }
  const [actualPage, actualSize, totalElements, totalPages] = raw.map(Number);
  if (![actualPage, actualSize, totalElements, totalPages].every(Number.isSafeInteger)
      || actualPage !== page || actualSize !== size || result.content.length > actualSize || result.content.length > totalElements) {
    throw new OfferApiError('Matching returned invalid match history pagination.');
  }
  return { content: result.content.map((match) => mapOfferMatch(match, offerId)), page: actualPage, size: actualSize,
    totalElements, totalPages, first: result.first, last: result.last };
}

/** Validate new V2 terms and expiry here so exact replays remain possible after the original deadline. */
export async function createOffer(userId: string, key: string, payload: CreateOfferPayload, minorUnits: MinorUnits): Promise<Offer> {
  const errors = validateOfferAmounts({
    fromCurrency: payload.fromCurrency, toCurrency: payload.toCurrency, amount: payload.amount,
    receiveAmount: payload.expectedReceiveAmount, minimum: payload.minMatchAmount ?? '', maximum: payload.maxMatchAmount ?? '',
  }, minorUnits);
  const message = Object.values(errors)[0];
  if (message) throw new OfferApiError(message, 400, 'INVALID_OFFER_AMOUNT');
  if ((payload.autoExpire === true || payload.expiresAt != null)
      && (!payload.expiresAt || Date.parse(payload.expiresAt) <= Date.now())) {
    throw new OfferApiError('Select a future expiry date and time.', 400, 'INVALID_OFFER_EXPIRY');
  }
  return submitSavedOffer(userId, key, payload);
}

/**
 * Preview only the creator’s receiving fee for one match. Never infer an unavailable fee or debit.
 * @returns The reviewed fee version and amounts to show before reserving the sender’s funds.
 */
export async function previewCreatorFee(userId: string, values: OfferAmounts, minorUnits: MinorUnits) {
  const { fromCurrency, toCurrency } = values;
  if (!uuidPattern.test(userId) || fromCurrency === toCurrency || Object.keys(validateOfferAmounts(values, minorUnits)).length) {
    throw new OfferApiError('Review the offer details before pricing.', 400);
  }
  const sample = creatorExample(values, minorUnits);
  const { body, correlationId } = await apiRequest('/api/v1/fees/settlements/participant-preview', {
    service: 'Fee', parse: parseFinancialEvidence, expectedStatus: 200, uncertain: '',
    init: { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
      body: JSON.stringify({ role: 'CREATOR', sendCurrency: fromCurrency, receiveCurrency: toCurrency, ...sample }) },
  });
  const price = body as Record<string, unknown> | null;
  if (!price || typeof price.feeConfigId !== 'string' || !uuidPattern.test(price.feeConfigId)
      || typeof price.feeConfigVersion !== 'string' || !/^[1-9]\d*$/.test(price.feeConfigVersion)
      || price.feeCurrency !== toCurrency || price.deductionSource !== 'RECEIVE'
      || !sameStoredAmount(sample.sendAmount, price.totalSendDebitAmount)
      || typeof price.feeAmount !== 'string' || decimalUnits(price.feeAmount, minorUnits[toCurrency], 15) === null
      || typeof price.netReceiveAmount !== 'string' || !validIncludedAmounts(sample.receiveAmount, price.feeAmount, price.netReceiveAmount)) {
    throw new Error('The creator fee could not be verified. Reference ' + correlationId);
  }
  return { ...sample, feeConfigId: price.feeConfigId, version: price.feeConfigVersion,
    feeAmount: price.feeAmount, netReceiveAmount: price.netReceiveAmount };
}

/** Submit the reviewed rule, saved key and amounts unchanged. A contradictory receipt leaves recovery available. */
export async function submitSavedOffer(userId: string, key: string, payload: CreateOfferPayload): Promise<Offer> {
  if (payload.creatorFeeConfigId !== undefined && !uuidPattern.test(payload.creatorFeeConfigId)) {
    throw new OfferApiError('Review the creator fee before submitting.', 400);
  }
  const amounts = [payload.amount, payload.expectedReceiveAmount, payload.minMatchAmount, payload.maxMatchAmount];
  if (typeof payload.amount !== 'string' || typeof payload.expectedReceiveAmount !== 'string'
      || !amounts.every((value) => value === null || decimalUnits(value, 4, 15) !== null)) {
    throw new OfferApiError('An offer amount cannot be stored exactly.', 400, 'INVALID_OFFER_AMOUNT');
  }
  if ((payload.autoExpire !== undefined && typeof payload.autoExpire !== 'boolean')
      || (payload.expiresAt != null && !isOffsetTimestamp(payload.expiresAt))
      || (payload.autoExpire === true && payload.expiresAt == null)
      || (payload.autoExpire === false && payload.expiresAt != null)) {
    throw new OfferApiError('Choose a valid expiry date or select no expiry.', 400, 'INVALID_OFFER_EXPIRY');
  }
  const body: CreateOfferPayload = { fromCurrency: payload.fromCurrency, toCurrency: payload.toCurrency,
    amount: payload.amount, expectedReceiveAmount: payload.expectedReceiveAmount,
    minMatchAmount: payload.minMatchAmount, maxMatchAmount: payload.maxMatchAmount,
    expiresAt: payload.expiresAt, autoExpire: payload.autoExpire, creatorFeeConfigId: payload.creatorFeeConfigId };
  const receipt = await apiRequest('/api/v2/offers', { service: 'Offer', error: OfferApiError,
    confirmsRefusal: (error, status) => status === 409 && error.errorCode === 'CREATOR_PRICE_CHANGED'
      && error.message === 'The creator fee changed. Review the new price before creating an offer.',
    parse: parseFinancialEvidence, expectedStatus: 201, init: {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-User-ID': userId, 'Idempotency-Key': key },
    body: JSON.stringify(body) } });
  try {
    const offer = mapOffer(receipt.body);
    if (offer.userId === userId && offer.fromCurrency === payload.fromCurrency && offer.toCurrency === payload.toCurrency
        && sameStoredAmount(payload.amount, offer.totalAmount)
        && sameStoredAmount(payload.expectedReceiveAmount, offer.expectedReceiveAmount)
        && (payload.minMatchAmount === null ? offer.minMatchAmount === null : sameStoredAmount(payload.minMatchAmount, offer.minMatchAmount))
        && (payload.maxMatchAmount === null ? offer.maxMatchAmount === null : sameStoredAmount(payload.maxMatchAmount, offer.maxMatchAmount))) return offer;
  } catch { /* An unverified receipt must preserve the original request. */ }
  throw new OfferApiError('Check the offer and wallet before proceeding.', undefined, undefined, undefined, receipt.correlationId, true);
}

/** Confirm cancellation only with the original reason and no release. Fund recovery is a separate operation. */
export async function cancelOffer(offerId: string, key: string, reason: string): Promise<CancelOfferResponse> {
  const { body: value, correlationId } = await apiRequest(`/api/v1/admin/offers/${encodeURIComponent(offerId)}/cancel`, {
    service: 'Offer', error: OfferApiError, parse: parseLosslessJson, expectedStatus: 200, init: { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify({ reason }) } });
  const result = value as Record<string, unknown> | null;
  if (!result || result.offerId !== offerId || result.status !== 'CANCELLED'
      || typeof result.adminId !== 'string' || !uuidPattern.test(result.adminId)
      || result.reason !== reason.trim() || !isOffsetTimestamp(result.cancelledAt)
      || !sameStoredAmount('0', result.releasedAmount)) {
    throw new OfferApiError('The Offer service returned an invalid cancellation response.', undefined, undefined, undefined, correlationId, true);
  }
  return result as unknown as CancelOfferResponse;
}

/** Construct a scoped route for the selected offer, before contacting the gateway. */
function offerRecoveryBase(offer: RecoveryOffer): string {
  if (!uuidPattern.test(offer.offerId) || !uuidPattern.test(offer.userId) || !/^[A-Z]{3}$/.test(offer.fromCurrency)) {
    throw new OfferApiError('Select a valid offer before checking its recovery.', 400);
  }
  return `/api/v1/offers/${encodeURIComponent(offer.offerId)}`;
}

/** Construct a scoped route for an existing backend recovery operation. */
function existingRecoveryPath(offer: RecoveryOffer, recoveryId: string): string {
  if (!uuidPattern.test(recoveryId)) throw new OfferApiError('The recovery ID is invalid.', 400);
  return `${offerRecoveryBase(offer)}/recoveries/${encodeURIComponent(recoveryId)}`;
}

/** Give each recovery request its own reference while preserving the original key on a replay. */
function recoveryRequest(url: string, init?: RequestInit): Promise<OfferHttpResponse> {
  const requestId = crypto.randomUUID();
  const headers = new Headers(init?.headers);
  headers.set(correlationHeader, requestId);
  return apiRequest(url, { service: 'Offer', init: { credentials: 'same-origin', ...init, headers },
    error: OfferApiError, parse: parseLosslessJson });
}

/** Read authoritative offer accounting through the same-origin operator gateway. */
export async function getInactiveOfferFunds(offer: RecoveryOffer): Promise<InactiveOfferFunds> {
  const response = await recoveryRequest(`${offerRecoveryBase(offer)}/inactive-funds`);
  const funds = response.body as Record<string, unknown> | null;
  if (!funds || funds.offerId !== offer.offerId || funds.userId !== offer.userId || funds.currency !== offer.fromCurrency
      || (funds.offerStatus !== 'CANCELLED' && funds.offerStatus !== 'EXPIRED' && funds.offerStatus !== 'FULLY_FILLED')
      || !isNonnegativeDecimal(funds.remainingUnmatchedAmount) || !isNonnegativeDecimal(funds.recoverableAmount)
      || !isNonnegativeDecimal(funds.confirmedRecoveredAmount) || !isNonnegativeDecimal(funds.unavailableClaimedAmount)
      || typeof funds.requiresReview !== 'boolean'
      || (funds.canAttemptRecovery !== undefined && typeof funds.canAttemptRecovery !== 'boolean')
      || (funds.pendingRecoveryId !== null && (typeof funds.pendingRecoveryId !== 'string' || !uuidPattern.test(funds.pendingRecoveryId)))) {
    throw new OfferApiError('The Offer service returned invalid recovery details.',
      undefined, undefined, undefined, response.correlationId);
  }
  return { ...funds, canAttemptRecovery: funds.canAttemptRecovery === true } as unknown as InactiveOfferFunds;
}

/** Retain the exact amount and distinguish a terminal backend result from an unresolved write. */
function mapRecovery(response: OfferHttpResponse, offer: RecoveryOffer,
                    method: 'GET' | 'POST', expectedId?: string, retryKey?: string): OfferFundRecovery {
  const result = response.body as Record<string, unknown> | null;
  const failed = result?.status === 'FAILED';
  if (!result || result.offerId !== offer.offerId || result.currency !== offer.fromCurrency
      || typeof result.recoveryId !== 'string' || !uuidPattern.test(result.recoveryId)
      || (expectedId !== undefined && result.recoveryId !== expectedId)
      || !isOffsetTimestamp(result.createdAt) || !isNonnegativeDecimal(result.amount)
      || (!failed && result.status !== 'PENDING' && result.status !== 'CONFIRMED' && result.status !== 'NO_FUNDS')
      || (result.status === 'NO_FUNDS' ? isPositiveDecimal(result.amount) : !isPositiveDecimal(result.amount))
      || (result.status === 'CONFIRMED' ? !isOffsetTimestamp(result.confirmedAt) : result.confirmedAt !== null)
      || (failed ? !isSafeReference(result.failureReference, retryKey) : result.failureReference != null)
      || response.status !== (method === 'POST' && result.status === 'PENDING' ? 202 : 200)) {
    throw new OfferApiError('The Offer service returned an invalid recovery result.',
      undefined, undefined, undefined, response.correlationId);
  }
  return {
    ...result,
    failureReference: result.failureReference ?? null,
    correlationId: response.correlationId,
  } as unknown as OfferFundRecovery;
}

/** Starts or replays all-eligible recovery using the exact original key and no caller-supplied amount. */
export async function startOfferRecovery(offer: RecoveryOffer, key: string): Promise<OfferFundRecovery> {
  if (!uuidPattern.test(key)) throw new OfferApiError('The recovery request ID is invalid.', 400);
  const value = await recoveryRequest(`${offerRecoveryBase(offer)}/recoveries`, { method: 'POST',
    headers: { 'Idempotency-Key': key } });
  return mapRecovery(value, offer, 'POST', undefined, key);
}

/** Reads one existing operation without starting or retrying Wallet work. */
export async function getOfferRecovery(offer: RecoveryOffer, recoveryId: string): Promise<OfferFundRecovery> {
  const value = await recoveryRequest(existingRecoveryPath(offer, recoveryId));
  return mapRecovery(value, offer, 'GET', recoveryId);
}

/** Resumes the backend's original financial operation under the authenticated gateway identity. */
export async function resumeOfferRecovery(offer: RecoveryOffer, recoveryId: string): Promise<OfferFundRecovery> {
  const value = await recoveryRequest(`${existingRecoveryPath(offer, recoveryId)}/resume`, { method: 'POST' });
  return mapRecovery(value, offer, 'POST', recoveryId);
}
