export type OfferStatus = 'OPEN' | 'PARTIALLY_FILLED' | 'FULLY_FILLED' | 'EXPIRED' | 'CANCELLED';

/** Decimal values are retained as strings to avoid losing financial precision in JavaScript. */
export interface Offer {
  offerId: string; userId: string; fromCurrency: string; toCurrency: string;
  totalAmount: string; filledAmount: string; remainingAmount: string; rate: string;
  minMatchAmount: string | null; maxMatchAmount: string | null; expectedReceiveAmount?: string | null;
  status: OfferStatus; expiresAt: string; createdAt: string;
}

export interface OfferPage { content: Offer[]; page: number; size: number; totalElements: number; totalPages: number }
/** One indicative marketplace offer. Amounts are in the maker's fromCurrency. */
export interface MarketplaceOffer {
  offerId: string; fromCurrency: string; toCurrency: string; remainingAmount: string;
  rate: string; status: 'OPEN' | 'PARTIALLY_FILLED'; expiresAt: string;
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
  minMatchAmount: string | null; maxMatchAmount: string | null; expiresAt: string;
}
export interface CancelOfferResponse {
  offerId: string; adminId: string; status: 'CANCELLED'; releasedAmount: string; reason: string; cancelledAt: string;
}

export class OfferApiError extends Error {
  /** Preserve HTTP and field details so the UI can explain rejection and reconcile uncertain writes. */
  constructor(message: string, public status?: number, public code?: string, public validationErrors?: Record<string, string>) {
    super(message);
  }
}

/** Quote JSON number tokens outside strings, preserving arbitrary-precision service amounts. */
function parseLosslessJson(raw: string): unknown {
  let output = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < raw.length;) {
    const char = raw[i];
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      i++;
    } else if (char === '"') {
      inString = true;
      output += char;
      i++;
    } else if (char === '-' || (char >= '0' && char <= '9')) {
      const token = raw.slice(i).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
      if (!token) throw new Error('Invalid JSON number');
      output += `"${token[0]}"`;
      i += token[0].length;
    } else { output += char; i++; }
  }
  return JSON.parse(output) as unknown;
}

/** Send an Offer request while retaining exact decimals and backend error information. */
async function request(url: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  try { response = await fetch(url, init); }
  catch { throw new OfferApiError('The Offer service could not be reached. The request outcome may be unknown.'); }
  let body: unknown;
  try { body = parseLosslessJson(await response.text()); }
  catch {
    if (!response.ok) throw new OfferApiError(`Offer service request failed (${response.status}).`, response.status);
    throw new OfferApiError('The Offer service returned an unreadable response. The request outcome may be unknown.');
  }
  if (!response.ok) {
    const error = body as { message?: string; code?: string; errorCode?: string; validationErrors?: Record<string, string> } | null;
    throw new OfferApiError(error?.message || `Offer service request failed (${response.status}).`, response.status,
      error?.errorCode || error?.code, error?.validationErrors);
  }
  return body;
}

/** Classify a write response that may require reconciliation before any new request. */
export function uncertainOutcome(error: unknown): boolean {
  if (error instanceof OfferApiError && (error.code === 'ADMIN_IDENTITY_NOT_CONFIGURED' || error.code === 'USER_IDENTITY_NOT_CONFIGURED')) return false;
  // A cancellation replay may return 409 even though the first request succeeded.
  return !(error instanceof OfferApiError) || error.status === undefined || error.status >= 500
    || error.status === 408 || error.status === 409 || error.status === 429;
}

const offerStatuses: OfferStatus[] = ['OPEN', 'PARTIALLY_FILLED', 'FULLY_FILLED', 'EXPIRED', 'CANCELLED'];
const decimalPattern = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Test a JSON decimal string for positivity without rounding through JavaScript Number. */
function isPositiveDecimal(value: unknown): value is string {
  if (typeof value !== 'string' || !decimalPattern.test(value) || value.startsWith('-')) return false;
  return /[1-9]/.test(value.split(/[eE]/, 1)[0]);
}

/** Check a service offset timestamp without changing the original cursor text. */
function isOffsetTimestamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
    && Number.isFinite(Date.parse(value));
}

/** Fetch one live page for a customer's send budget and retain its exact continuation cursor. */
export async function searchMarketplaceOffers(search: MarketplaceSearch): Promise<MarketplacePage> {
  const source = search.sourceCurrency.toUpperCase();
  const target = search.targetCurrency.toUpperCase();
  const size = search.size ?? 20;
  const amountParts = typeof search.sendAmount === 'string' ? /^(\d{1,15})(?:\.(\d{1,4}))?$/.exec(search.sendAmount) : null;
  const amountUnits = amountParts ? BigInt(amountParts[1]) * 10000n + BigInt((amountParts[2] || '').padEnd(4, '0')) : 0n;
  if (!uuidPattern.test(search.userId) || !/^[A-Z]{3}$/.test(source) || !/^[A-Z]{3}$/.test(target) || source === target
      || !amountParts || amountUnits <= 0n || !Number.isInteger(size) || size < 1 || size > 100
      || (search.allowPartial !== undefined && typeof search.allowPartial !== 'boolean')) {
    throw new OfferApiError('Choose a user, different currencies, and a positive send amount with up to four decimal places.', 400, 'INVALID_MARKETPLACE_SEARCH');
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
        || !isPositiveDecimal(row.remainingAmount) || !isPositiveDecimal(row.rate) || !isOffsetTimestamp(row.expiresAt)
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
  const strings = ['offerId', 'userId', 'fromCurrency', 'toCurrency', 'expiresAt', 'createdAt'];
  const decimals = ['totalAmount', 'filledAmount', 'remainingAmount', 'rate'];
  const optionalDecimals = ['minMatchAmount', 'maxMatchAmount'];
  if (!strings.every((key) => typeof offer[key] === 'string' && offer[key] !== '')
      || !decimals.every((key) => typeof offer[key] === 'string' && decimalPattern.test(offer[key] as string))
      || !optionalDecimals.every((key) => offer[key] === null || (typeof offer[key] === 'string' && decimalPattern.test(offer[key] as string)))
      || (offer.expectedReceiveAmount !== undefined && offer.expectedReceiveAmount !== null
        && (typeof offer.expectedReceiveAmount !== 'string' || !decimalPattern.test(offer.expectedReceiveAmount)))
      || !offerStatuses.includes(offer.status as OfferStatus)) {
    throw new OfferApiError('The Offer service returned an invalid offer.');
  }
  return offer as unknown as Offer;
}

/** Fetch a page of admin offers, forwarding only the filters the service supports. */
export async function listOffers(filters: { status?: OfferStatus; userId?: string; page?: number; size?: number } = {}): Promise<OfferPage> {
  const query = new URLSearchParams({ page: String(filters.page ?? 0), size: String(filters.size ?? 20) });
  // Stable sorting makes paginated navigation deterministic when timestamps tie.
  query.append('sort', 'createdAt,desc');
  query.append('sort', 'id,asc');
  if (filters.status) query.set('status', filters.status);
  if (filters.userId) query.set('userId', filters.userId);
  const result = await request(`/api/v1/admin/offers?${query}`) as { content?: unknown; page?: unknown; size?: unknown; totalElements?: unknown } | null;
  const raw = [result?.page, result?.size, result?.totalElements];
  const [page, size, totalElements] = raw.map(Number);
  if (!Array.isArray(result?.content) || !raw.every((v) => typeof v === 'string' && /^\d+$/.test(v))
      || ![page, size, totalElements].every(Number.isSafeInteger) || page < 0 || size < 1 || totalElements < 0
      || result.content.length > size || result.content.length > totalElements) {
    throw new OfferApiError('The Offer service returned invalid pagination information.');
  }
  return { content: result.content.map(mapOffer), page, size, totalElements, totalPages: Math.ceil(totalElements / size) };
}

/** Create an offer on behalf of the selected user, retaining the same key and payload for recovery. */
export async function createOffer(userId: string, key: string, payload: CreateOfferPayload): Promise<Offer> {
  // Reject values that the Offer and Wallet NUMERIC(19,4) columns cannot represent exactly.
  const amounts = [payload.amount, payload.expectedReceiveAmount, payload.minMatchAmount, payload.maxMatchAmount];
  if (typeof payload.amount !== 'string' || typeof payload.expectedReceiveAmount !== 'string'
      || !amounts.every((value) => value === null || (typeof value === 'string' && /^\d+(?:\.\d{1,4})?$/.test(value)
      && value.split('.')[0].replace(/^0+/, '').length <= 15))) {
    throw new OfferApiError('Offer amounts must have no more than 15 whole digits and four decimal places.', 400, 'INVALID_OFFER_AMOUNT');
  }
  const body: CreateOfferPayload = { fromCurrency: payload.fromCurrency, toCurrency: payload.toCurrency,
    amount: payload.amount, expectedReceiveAmount: payload.expectedReceiveAmount,
    minMatchAmount: payload.minMatchAmount, maxMatchAmount: payload.maxMatchAmount, expiresAt: payload.expiresAt };
  return mapOffer(await request('/api/v2/offers', { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-User-ID': userId, 'Idempotency-Key': key },
    body: JSON.stringify(body) }));
}

/** Cancel an offer; a lost response must be reconciled because successful replays are not stored. */
export async function cancelOffer(offerId: string, key: string, reason: string): Promise<CancelOfferResponse> {
  const value = await request(`/api/v1/admin/offers/${encodeURIComponent(offerId)}/cancel`, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify({ reason }) });
  const result = value as Record<string, unknown> | null;
  if (!result || result.offerId !== offerId || result.status !== 'CANCELLED'
      || typeof result.adminId !== 'string' || typeof result.reason !== 'string' || typeof result.cancelledAt !== 'string'
      || typeof result.releasedAmount !== 'string' || !decimalPattern.test(result.releasedAmount)) {
    throw new OfferApiError('The Offer service returned an invalid cancellation response.');
  }
  return result as unknown as CancelOfferResponse;
}
