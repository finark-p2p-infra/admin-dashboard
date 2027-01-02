import { rehearsal } from '../../../shared/fullAmount';
import type { AdminSession } from '../../session/sessionApi';
import { adminGet, apiRequest, DashboardApiError, uniqueFields } from '../../../shared/http/apiErrors';
import { displayAmount, isCurrencyScale, type MinorUnits } from '../../../shared/utils/matchAmount';
import type { CreateUserFormValues } from '../pages/CreateUserPage';
import type { UserRecord, WalletSummary } from '../types';

export const profileGrants = {
  read: 'user.profiles.read', create: 'user.profiles.create', update: 'user.profiles.update',
} as const;
export const walletGrants = {
  balances: 'wallet.balances.read', ledger: 'wallet.ledger.read', create: 'wallet.accounts.create',
} as const;
export const customerId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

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
  const service = url.startsWith(walletRoot + '/') ? 'Wallet' : 'User';
  const { body, correlationId } = !init?.method && !rehearsal
    ? await adminGet(url, { service, error: ApiError }, init?.signal ?? undefined)
    : await apiRequest(url, { service, init, error: ApiError,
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
  return Boolean(user) && (rehearsal || (customerId.test(user.userId)
    && ['ACTIVE', 'SUSPENDED', 'LOCKED', 'PENDING_VERIFICATION'].includes(user.status)
    && ['NOT_STARTED', 'BASIC_SUBMITTED', 'VERIFIED', 'REJECTED'].includes(user.kycStatus ?? '')))
    && [user.userId, user.firstName, user.lastName, user.email, user.status, user.createdAt]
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
export async function listUsers(query: string, status: string, page: number, signal?: AbortSignal): Promise<UserPage> {
  const params = new URLSearchParams({ page: String(page), size: '20' });
  if (query.trim()) params.set('query', query.trim());
  if (status !== 'All') params.set('status', status.toUpperCase());
  const result = await request<{ content: ApiUser[]; number: number; totalElements: number; totalPages: number }>(
    `/api/v1/admin/users?${params}`, value => Array.isArray(value.content) && value.content.every(validProfile)
      && [value.number, value.totalElements, value.totalPages].every(n => Number.isSafeInteger(n) && n >= 0)
      && value.number === page, { signal });
  return { ...result, content: result.content.map(mapUser) };
}
/** Load only a valid profile for the requested service ID. */
export async function getUser(id: string, signal?: AbortSignal): Promise<UserRecord> {
  if (!rehearsal && !customerId.test(id)) throw new ApiError('Invalid customer identifier.');
  return mapUser(await request<ApiUser>(`/api/v1/admin/users/${encodeURIComponent(id)}`, user => validProfile(user) && user.userId === id, { signal }));
}
/**
 * Bind one administrator write to the current administrator session. The rehearsal has no server session.
 * @param grant operation permission, checked again by the owning service
 * @param session current Gateway projection, kept in memory only
 */
function adminCommand(grant: string, session?: AdminSession): RequestInit {
  if (rehearsal && !session) return { headers: { 'Content-Type': 'application/json' } };
  if (!session?.csrf || !session.permissions.includes(grant)) throw new ApiError('Access denied.', 403);
  return { credentials: 'same-origin', mode: 'same-origin', redirect: 'error', cache: 'no-store',
    referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', 'X-CSRF-TOKEN': session.csrf } };
}

/** Update editable fields and keep the outcome uncertain if the returned identity differs. */
export async function updateProfile(userId: string, values: { firstName: string; lastName: string; phoneNumber: string; countryOfResidence: string; nationality: string }, session?: AdminSession): Promise<UserRecord> {
  if (!rehearsal && !customerId.test(userId)) throw new ApiError('Invalid customer identifier.');
  const local = rehearsal && !session;
  const path = local ? '/api/v1/users/me' : '/api/v1/admin/users/' + encodeURIComponent(userId);
  const init = adminCommand(profileGrants.update, session);
  if (local) init.headers = { ...init.headers, 'X-User-Id': userId };
  const response = await request<ApiUser>(path, user => validProfile(user) && user.userId === userId,
    { ...init, method: 'PATCH',
    body: JSON.stringify({ firstName: values.firstName.trim(), lastName: values.lastName.trim(), phoneNumber: values.phoneNumber.trim() || null,
      countryOfResidence: values.countryOfResidence.trim() || null, nationality: values.nationality.trim() || null }) });
  return mapUser(response);
}
/** Create one user and validate the profile before the separate wallet request. */
export async function createUser(values: CreateUserFormValues, session?: AdminSession): Promise<UserRecord> {
  const { firstName, lastName, email, phoneNumber, countryOfResidence, nationality } = values;
  return mapUser(await request<ApiUser>('/api/v1/users', user => validProfile(user)
    && user.email.toLowerCase() === email.trim().toLowerCase(), { ...adminCommand(profileGrants.create, session), method: 'POST',
    body: JSON.stringify({ firstName, lastName, email, phoneNumber: phoneNumber || null,
      countryOfResidence: countryOfResidence || null, nationality: nationality || null }) }));
}
export const walletRoot = rehearsal ? '/internal/wallets' : '/api/v1/admin/wallets';

/** Build one unambiguous owner path for discovery, ledger history or creation. */
export function walletPath(userId: string) {
  if (!rehearsal && !customerId.test(userId)) throw new ApiError('Invalid customer identifier.');
  return walletRoot + '/users/' + encodeURIComponent(userId);
}

export interface CurrencyMetadata { currencies: string[]; minorUnits: MinorUnits }

/** Read the approved Wallet catalogue and verify a scale for each active currency. */
export async function getCurrencyMetadata(signal?: AbortSignal): Promise<CurrencyMetadata> {
  const options = {
    service: 'Wallet' as const, error: ApiError,
    // Reject fractional or exponential scale tokens before JSON.parse can round them to an integer.
    parse: (raw: string) => uniqueFields(raw) && !/:\s*-?\d+[.eE]/.test(raw) ? JSON.parse(raw) : null,
  };
  const path = walletRoot + '/currencies';
  const { body, correlationId } = rehearsal ? await apiRequest(path, { ...options, expectedStatus: 200 })
    : await adminGet(path, options, signal);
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
export const currencyMetadataQuery = { queryKey: ['wallet-currencies'], queryFn: () => getCurrencyMetadata(), retry: false };
/** Verify the requested owner and exact balance strings before reconciling a customer wallet. */
export function getAvailability(userId: string, signal?: AbortSignal): Promise<WalletAvailability> {
  const amount = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;
  return request<WalletAvailability>(walletPath(userId) + '/availability',
    value => value.userId === userId && Array.isArray(value.availableCurrencies)
      && value.availableCurrencies.every(currency => /^[A-Z]{3}$/.test(currency))
      && Array.isArray(value.wallets) && value.wallets.every(wallet => wallet && /^[A-Z]{3}$/.test(wallet.currency)
        && (rehearsal || (wallet.userId === userId && customerId.test(wallet.walletId ?? '')))
        && typeof wallet.availableBalance === 'string' && amount.test(wallet.availableBalance)
        && typeof wallet.reservedBalance === 'string' && amount.test(wallet.reservedBalance))
      && new Set([...value.availableCurrencies, ...value.wallets.map(w => w.currency)]).size
        === value.availableCurrencies.length + value.wallets.length, { signal });
}
/** Submit one owner-bound currency selection with its original key and verify the complete receipt. */
export function createWallets(userId: string, currencies: string[], key: string, session?: AdminSession): Promise<unknown> {
  // Wallet interprets an empty list as all supported currencies; never send it here.
  if (!currencies.length || currencies.length > 25 || new Set(currencies).size !== currencies.length
      || currencies.some(code => !/^[A-Z]{3}$/.test(code)) || (!rehearsal && !customerId.test(key))) {
    throw new ApiError('Select valid wallet currencies and retry with the original request.', 400);
  }
  const init = adminCommand(walletGrants.create, session);
  return request<{ userId: string; wallets: Array<{userId: string; currency: string; walletId: string}> }>(walletPath(userId),
    value => value.userId === userId && Array.isArray(value.wallets) && value.wallets.length === currencies.length
      && value.wallets.every(row => row && row.userId === userId && currencies.includes(row.currency)
        && typeof row.walletId === 'string' && row.walletId.length > 0 && (rehearsal || customerId.test(row.walletId)))
      && new Set(value.wallets.map(row => row.currency)).size === currencies.length
      && new Set(value.wallets.map(row => row.walletId)).size === currencies.length, { ...init, method: 'POST',
    headers: { ...init.headers, 'Idempotency-Key': key }, body: JSON.stringify({ currencies }) });
}

export interface PendingWallet { userId: string; currencies: string[]; key: string; }
/** Scope saved request keys to the administrator and customer without persisting profile or balance data. */
function pendingKey(userId: string, session?: AdminSession) {
  return 'p2p-admin.pending-wallet.' + (session ? session.account.id + '.' : '') + userId;
}
/** Restore a valid pending wallet request from this tab's session storage. */
export function getPendingWallet(userId: string, session?: AdminSession): PendingWallet | null {
  try {
    const raw = sessionStorage.getItem(pendingKey(userId, session));
    if (!raw) return null;
    const value = JSON.parse(raw) as PendingWallet;
    return value.userId === userId && typeof value.key === 'string' && (!session || customerId.test(value.key))
      && Array.isArray(value.currencies) && value.currencies.length > 0 && value.currencies.length <= 25
      && value.currencies.every(c => typeof c === 'string' && /^[A-Z]{3}$/.test(c)) ? value : null;
  } catch { return null; }
}
/** Persist the exact wallet request before sending so an uncertain result can be retried. */
export function savePendingWallet(pending: PendingWallet, session?: AdminSession): void {
  // Refuse to send a command if its retry key cannot be saved across navigation/reloads.
  sessionStorage.setItem(pendingKey(pending.userId, session), JSON.stringify(pending));
}
/** Remove a wallet request once its outcome is resolved. */
export function clearPendingWallet(userId: string, session?: AdminSession): void { sessionStorage.removeItem(pendingKey(userId, session)); }
/** Retain the manual reconciliation guard on transport failures, route misses or conflicting evidence. */
export function uncertainUserOutcome(error: unknown): boolean {
  return !(error instanceof ApiError) || error.ambiguous || error.status === undefined || error.status >= 500
    || [404, 408, 429].includes(error.status);
}
/** Treat wallet conflicts as unresolved until the existing idempotency key is reconciled. */
export function uncertainOutcome(error: unknown): boolean {
  return uncertainUserOutcome(error) || (error instanceof ApiError && error.status === 409);
}
