export type OfferStatus = 'OPEN' | 'PARTIALLY_FILLED' | 'FULLY_FILLED' | 'EXPIRED' | 'CANCELLED';

/** Decimal values are retained as strings to avoid losing financial precision in JavaScript. */
export interface Offer {
  offerId: string; userId: string; fromCurrency: string; toCurrency: string;
  totalAmount: string; filledAmount: string; remainingAmount: string; rate: string;
  minMatchAmount: string | null; maxMatchAmount: string | null; expectedReceiveAmount?: string | null;
  status: OfferStatus; expiresAt: string; createdAt: string;
}

export interface OfferPage { content: Offer[]; page: number; size: number; totalElements: number; totalPages: number }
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
