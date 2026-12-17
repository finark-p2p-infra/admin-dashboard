import { apiRequest, DashboardApiError, uniqueFields } from '../../../shared/http/apiErrors';
import { displayAmount, isCurrencyScale, type MinorUnits } from '../../../shared/utils/matchAmount';
import type { CreateUserFormValues } from '../pages/CreateUserPage';
import type { UserRecord, WalletSummary } from '../types';

/** Keep User and Wallet failures recognizable to the existing manual recovery controls. */
export class ApiError extends DashboardApiError {}

/** Display approved API guidance or a local fallback for unrelated browser failures. */
export function apiMessage(error: unknown, fallback: string): string {
  return error instanceof ApiError ? error.message : fallback;
}

/** Attach the safe trace when a recovery action needs more specific instructions than the generic error. */
export function withReference(message: string, error: unknown): string {
  return error instanceof ApiError && error.correlationId ? `${message} Reference ${error.correlationId}` : message;
}

/** Validate successful responses as well as errors so a malformed reply cannot retire a pending write. */
async function request<T>(url: string, validate: (value: T) => boolean, init?: RequestInit): Promise<T> {
  const service = url.startsWith('/internal/wallets/') ? 'Wallet' : 'User';
  const { body, correlationId } = await apiRequest(url, { service, init, error: ApiError,
    expectedStatus: init?.method === 'POST' ? 201 : 200,
    confirmsRefusal: (reply, status) => service === 'Wallet' && status === 409 && reply.errorCode === 'IDEMPOTENCY_CONFLICT'
      && reply.message === 'A request with this Idempotency-Key previously failed' && !('detail' in reply),
  });
  if (!body || !validate(body as T)) {
    throw new ApiError(`${service} returned an invalid response.`, undefined, undefined, undefined, correlationId, true);
  }
  return body as T;
}

interface ApiUser {
  userId: string; firstName: string; lastName: string; email: string; status: string;
  createdAt: string; phoneNumber: string | null; countryOfResidence: string | null;
  nationality: string | null; kycStatus: string | null;
}
export interface WalletAvailability {
  userId: string;
  wallets: Array<{ walletId?: string; userId?: string; currency: string; availableBalance: string; reservedBalance: string; status?: string }>;
  availableCurrencies: string[];
}
export interface UserPage { content: UserRecord[]; number: number; totalElements: number; totalPages: number; }

/** Require the identity and display fields before opening a profile or provisioning wallets for it. */
function validProfile(user: ApiUser): boolean {
  return Boolean(user) && [user.userId, user.firstName, user.lastName, user.email, user.status, user.createdAt]
    .every(field => typeof field === 'string' && field.length > 0);
}

/** Convert a service profile into the dashboard's display model. */
function mapUser(user: ApiUser): UserRecord {
  return { id: user.userId, firstName: user.firstName, lastName: user.lastName,
    name: `${user.firstName} ${user.lastName}`, email: user.email,
    status: user.status === 'ACTIVE' ? 'Active' : user.status === 'SUSPENDED' ? 'Suspended' : user.status,
    joined: new Date(user.createdAt).toLocaleDateString(), createdAt: user.createdAt, phoneNumber: user.phoneNumber ?? undefined,
    countryOfResidence: user.countryOfResidence ?? undefined, nationality: user.nationality ?? undefined,
    kycStatus: user.kycStatus ?? undefined, wallets: [], activity: [] };
}
/** Format balance labels only. Missing metadata leaves the original Wallet amounts intact. */
export function mapWallets(data: WalletAvailability, units?: MinorUnits): WalletSummary[] {
  return data.wallets.map(wallet => ({
    currency: wallet.currency,
    available: displayAmount(wallet.availableBalance, units?.[wallet.currency]),
    reserved: displayAmount(wallet.reservedBalance, units?.[wallet.currency]),
  }));
}
/** Search a zero-based page of users and reject malformed results before rendering profiles. */
export async function listUsers(query: string, status: string, page: number): Promise<UserPage> {
  const params = new URLSearchParams({ page: String(page), size: '20' });
  if (query.trim()) params.set('query', query.trim());
  if (status !== 'All') params.set('status', status.toUpperCase());
  const result = await request<{ content: ApiUser[]; number: number; totalElements: number; totalPages: number }>(
    `/api/v1/admin/users?${params}`, value => Array.isArray(value.content) && value.content.every(validProfile)
      && [value.number, value.totalElements, value.totalPages].every(Number.isSafeInteger));
  return { ...result, content: result.content.map(mapUser) };
}
/** Load only a valid profile for the requested service ID. */
export async function getUser(id: string): Promise<UserRecord> {
  return mapUser(await request<ApiUser>(`/api/v1/admin/users/${encodeURIComponent(id)}`, user => validProfile(user) && user.userId === id));
}
/** Update editable fields and keep the outcome uncertain if the returned identity differs. */
export async function updateProfile(userId: string, values: { firstName: string; lastName: string; phoneNumber: string; countryOfResidence: string; nationality: string }): Promise<UserRecord> {
  const response = await request<ApiUser>('/api/v1/users/me', user => validProfile(user) && user.userId === userId,
    { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
    body: JSON.stringify({ firstName: values.firstName.trim(), lastName: values.lastName.trim(), phoneNumber: values.phoneNumber.trim() || null,
      countryOfResidence: values.countryOfResidence.trim() || null, nationality: values.nationality.trim() || null }) });
  return mapUser(response);
}
/** Create one user and validate the profile before the separate wallet request. */
export async function createUser(values: CreateUserFormValues): Promise<UserRecord> {
  const { firstName, lastName, email, phoneNumber, countryOfResidence, nationality } = values;
  return mapUser(await request<ApiUser>('/api/v1/users', validProfile, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ firstName, lastName, email, phoneNumber: phoneNumber || null,
      countryOfResidence: countryOfResidence || null, nationality: nationality || null }) }));
}
export interface CurrencyMetadata { currencies: string[]; minorUnits: MinorUnits }

/** Require one valid minor-unit count for each active currency. Never infer activation from a map key. */
export async function getCurrencyMetadata(): Promise<CurrencyMetadata> {
  const { body, correlationId } = await apiRequest('/internal/wallets/currencies', {
    service: 'Wallet', expectedStatus: 200, error: ApiError,
    // Reject fractional or exponential scale tokens before JSON.parse can round them to an integer.
    parse: raw => uniqueFields(raw) && !/:\s*-?\d+[.eE]/.test(raw) ? JSON.parse(raw) : null,
  });
  const { currencies, minorUnits } = (body ?? {}) as Partial<CurrencyMetadata>;
  if (!Array.isArray(currencies) || !currencies.length || new Set(currencies).size !== currencies.length
      || !minorUnits || typeof minorUnits !== 'object' || Array.isArray(minorUnits)
      || Object.keys(minorUnits).length !== currencies.length
      || !currencies.every(code => typeof code === 'string' && /^[A-Z]{3}$/.test(code)
        && Object.hasOwn(minorUnits, code) && isCurrencyScale(minorUnits[code]))) {
    throw new ApiError('Wallet currency precision is unavailable.', undefined, undefined, undefined, correlationId);
  }
  return { currencies, minorUnits };
}

/** Share Wallet's versioned currency catalogue across forms and balance views. */
export const currencyMetadataQuery = { queryKey: ['wallet-currencies'], queryFn: getCurrencyMetadata, retry: false };
/** Verify the requested owner and exact balance strings before using availability for reconciliation. */
export function getAvailability(userId: string): Promise<WalletAvailability> {
  return request<WalletAvailability>(`/internal/wallets/users/${encodeURIComponent(userId)}/availability`,
    value => value.userId === userId && Array.isArray(value.availableCurrencies)
      && value.availableCurrencies.every(currency => typeof currency === 'string')
      && Array.isArray(value.wallets) && value.wallets.every(wallet => wallet && typeof wallet.currency === 'string'
        && typeof wallet.availableBalance === 'string' && typeof wallet.reservedBalance === 'string'));
}
/** Create the selected wallets with the original key and verify exactly one receipt per owner and requested currency. */
export function createWallets(userId: string, currencies: string[], key: string): Promise<unknown> {
  // Wallet interprets an empty list as all supported currencies; never send it here.
  if (!currencies.length) throw new Error('Select at least one currency.');
  return request<{ userId: string; wallets: Array<{userId: string; currency: string; walletId: string}> }>(`/internal/wallets/users/${encodeURIComponent(userId)}`,
    value => value.userId === userId && Array.isArray(value.wallets) && value.wallets.length === currencies.length
      && value.wallets.every(row => row && row.userId === userId && currencies.includes(row.currency)
        && typeof row.walletId === 'string' && row.walletId.length > 0)
      && new Set(value.wallets.map(row => row.currency)).size === currencies.length
      && new Set(value.wallets.map(row => row.walletId)).size === currencies.length, { method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key }, body: JSON.stringify({ currencies }) });
}

export interface PendingWallet { userId: string; currencies: string[]; key: string; }
const pendingPrefix = 'p2p-admin.pending-wallet.';
/** Restore a valid pending wallet request from this tab's session storage. */
export function getPendingWallet(userId: string): PendingWallet | null {
  try {
    const raw = sessionStorage.getItem(pendingPrefix + userId);
    if (!raw) return null;
    const value = JSON.parse(raw) as PendingWallet;
    return value.userId === userId && typeof value.key === 'string' && Array.isArray(value.currencies) && value.currencies.every((c) => typeof c === 'string') ? value : null;
  } catch { return null; }
}
/** Persist the exact wallet request before sending so an uncertain result can be retried. */
export function savePendingWallet(pending: PendingWallet): void {
  // Refuse to send a command if its retry key cannot be saved across navigation/reloads.
  sessionStorage.setItem(pendingPrefix + pending.userId, JSON.stringify(pending));
}
/** Remove a wallet request once its outcome is resolved. */
export function clearPendingWallet(userId: string): void { sessionStorage.removeItem(pendingPrefix + userId); }
/** Retain the manual reconciliation guard on transport failures, route misses or conflicting evidence. */
export function uncertainUserOutcome(error: unknown): boolean {
  return !(error instanceof ApiError) || error.ambiguous || error.status === undefined || error.status >= 500
    || [404, 408, 429].includes(error.status);
}
/** Treat wallet conflicts as unresolved until the existing idempotency key is reconciled. */
export function uncertainOutcome(error: unknown): boolean {
  return uncertainUserOutcome(error) || (error instanceof ApiError && error.status === 409);
}
