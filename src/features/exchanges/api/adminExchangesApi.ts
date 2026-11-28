/** An administrative exchange leg. Amounts are preserved as decimal strings. */
export interface AdminExchangeLeg {
  matchId: string; offerId: string; creatorUserId: string; matchedAmount: string;
  counterAmount: string; rate: string; status: string; transactionId: string | null;
}
/** A durable exchange and its current target-currency settlement totals. */
export interface AdminExchange {
  batchId: string; userId: string; quoteId: string | null; createdAt: string; status: string;
  sourceCurrency: string; targetCurrency: string; requestedAmount: string; allocatedAmount: string;
  remainingAmount: string; requestedSourceAmount: string | null; quotedSourceAmount: string | null;
  unallocatedSourceAmount: string | null; quotedTargetAmount: string | null; legs?: AdminExchangeLeg[];
}
export interface ExchangePage { content: AdminExchange[]; page: number; size: number; totalElements: number; totalPages: number }
export interface ExchangeFilters { userId?: string; status?: string; page?: number; size?: number; fromDate?: string; toDate?: string }

/** Preserve number tokens before JSON parsing to avoid rounding financial values. */
function parseLossless(raw: string): unknown {
  let output = '', quoted = false, escaped = false;
  for (let i = 0; i < raw.length;) {
    const c = raw[i];
    if (quoted) { output += c; if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') quoted = false; i++; }
    else if (c === '"') { quoted = true; output += c; i++; }
    else if (c === '-' || (c >= '0' && c <= '9')) {
      const token = raw.slice(i).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
      if (!token) throw new Error('Invalid JSON');
      output += `"${token[0]}"`; i += token[0].length;
    } else { output += c; i++; }
  }
  return JSON.parse(output) as unknown;
}
/** Check untrusted JSON values before accessing object properties. */
function object(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const money = /^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
/** Validate a service decimal without converting it to floating point. */
function decimal(value: unknown): value is string { return typeof value === 'string' && money.test(value); }
/** Require a complete exchange record so malformed service data cannot appear successful. */
function exchange(value: unknown, detail: boolean): value is AdminExchange {
  if (!object(value) || typeof value.batchId !== 'string' || !uuid.test(value.batchId)
      || typeof value.userId !== 'string' || !uuid.test(value.userId)
      || !(value.quoteId === null || (typeof value.quoteId === 'string' && uuid.test(value.quoteId)))
      || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))
      || typeof value.status !== 'string' || typeof value.sourceCurrency !== 'string' || typeof value.targetCurrency !== 'string'
      || !['requestedAmount', 'allocatedAmount', 'remainingAmount'].every(key => decimal(value[key]))) return false;
  for (const key of ['requestedSourceAmount','quotedSourceAmount','unallocatedSourceAmount','quotedTargetAmount']) {
    if (value[key] !== null && value[key] !== undefined && !decimal(value[key])) return false;
  }
  return !detail || (Array.isArray(value.legs) && value.legs.every(leg => object(leg)
    && typeof leg.matchId === 'string' && uuid.test(leg.matchId)
    && typeof leg.offerId === 'string' && uuid.test(leg.offerId)
    && typeof leg.creatorUserId === 'string' && uuid.test(leg.creatorUserId)
    && typeof leg.status === 'string' && (leg.transactionId === null || (typeof leg.transactionId === 'string' && uuid.test(leg.transactionId)))
    && decimal(leg.matchedAmount) && decimal(leg.counterAmount) && decimal(leg.rate)));
}
/** Request admin data; a failed resume can have an unknown outcome and must be refreshed. */
async function request(path: string, method = 'GET'): Promise<unknown> {
  let response: Response;
  try { response = await fetch(path, {method}); }
  catch { throw new Error(method === 'POST' ? 'Resume outcome is unknown. Refresh the exchange before retrying.' : 'Unable to reach the Matching service.'); }
  let value: unknown;
  try { value = parseLossless(await response.text()); }
  catch { throw new Error(method === 'POST' ? 'Resume outcome is unknown. Refresh the exchange before retrying.' : 'The Matching service returned an unreadable response.'); }
  if (!response.ok) {
    const description = object(value) && typeof value.message === 'string' ? value.message : `Matching service request failed (${response.status}).`;
    if (method === 'POST' && (response.status >= 500 || response.status === 408 || response.status === 429)) {
      throw new Error(`${description} Resume outcome may be unknown; refresh the exchange before retrying.`);
    }
    throw new Error(description);
  }
  return value;
}
/** Search durable exchanges using optional filters and bounded server pagination. */
export async function searchAdminExchanges(filters: ExchangeFilters = {}): Promise<ExchangePage> {
  const params = new URLSearchParams();
  if (filters.userId) { if (!uuid.test(filters.userId)) throw new Error('Enter a valid user ID.'); params.set('userId', filters.userId); }
  if (filters.status) params.set('status', filters.status);
  if (filters.fromDate) params.set('fromDate', filters.fromDate);
  if (filters.toDate) params.set('toDate', filters.toDate);
  params.set('page', String(filters.page ?? 0)); params.set('size', String(filters.size ?? 20));
  const result = await request(`/internal/admin/exchanges?${params}`);
  if (!object(result) || !Array.isArray(result.content) || !result.content.every(item => exchange(item, false))) throw new Error('The Matching service returned an invalid exchange list.');
  const ints = ['page', 'size', 'totalElements', 'totalPages'].map(key => Number(result[key]));
  if (!ints.every(n => Number.isSafeInteger(n) && n >= 0) || ints[1] === 0) throw new Error('The Matching service returned invalid pagination.');
  return {content: result.content as AdminExchange[], page: ints[0], size: ints[1], totalElements: ints[2], totalPages: ints[3]};
}
/** Load the durable exchange and all its legs by reference. */
export async function getAdminExchange(id: string): Promise<AdminExchange> {
  if (!uuid.test(id)) throw new Error('Enter a valid exchange ID.');
  const result = await request(`/internal/admin/exchanges/${id}`);
  if (!exchange(result, true) || result.batchId !== id) throw new Error('The Matching service returned invalid exchange details.');
  return result;
}
/** Resume only a pending exchange using its original durable settlement identifiers. */
export async function resumeAdminExchange(id: string): Promise<AdminExchange> {
  if (!uuid.test(id)) throw new Error('Enter a valid exchange ID.');
  const result = await request(`/internal/admin/exchanges/${id}/resume`, 'POST');
  if (!exchange(result, true) || result.batchId !== id) throw new Error('Resume outcome is unknown. Refresh the exchange before retrying.');
  return result;
}
