import type { CreateUserFormValues } from '../pages/CreateUserPage';
import type { UserRecord, WalletSummary } from '../types';

export class ApiError extends Error {
  /** Preserve HTTP status and service error code so callers can distinguish retry outcomes. */
  constructor(message: string, public status?: number, public code?: string) { super(message); }
}

/** Parse a JSON API response, retaining uncertainty when transport or response parsing fails. */
async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try { response = await fetch(url, init); }
  catch { throw new ApiError('The service could not be reached. The request outcome may be unknown.'); }
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { message?: string; errorCode?: string };
    throw new ApiError(body.message || `Request failed (${response.status}).`, response.status, body.errorCode);
  }
  try { return await response.json() as T; }
  catch { throw new ApiError('The service returned an unreadable response. The request outcome may be unknown.'); }
}

interface ApiUser {
  userId: string; firstName: string; lastName: string; email: string; status: string;
  createdAt: string; phoneNumber: string | null; countryOfResidence: string | null;
  nationality: string | null; kycStatus: string | null;
}
export interface WalletAvailability {
  userId: string;
  wallets: Array<{ currency: string; availableBalance: string; reservedBalance: string; status?: string }>;
  availableCurrencies: string[];
}
export interface UserPage { content: UserRecord[]; number: number; totalElements: number; totalPages: number; }

/** Convert a service profile into the dashboard's display model. */
function mapUser(user: ApiUser): UserRecord {
  return { id: user.userId, firstName: user.firstName, lastName: user.lastName,
    name: `${user.firstName} ${user.lastName}`, email: user.email,
    status: user.status === 'ACTIVE' ? 'Active' : user.status === 'SUSPENDED' ? 'Suspended' : user.status,
    joined: new Date(user.createdAt).toLocaleDateString(), createdAt: user.createdAt, phoneNumber: user.phoneNumber ?? undefined,
    countryOfResidence: user.countryOfResidence ?? undefined, nationality: user.nationality ?? undefined,
    kycStatus: user.kycStatus ?? undefined, wallets: [], activity: [] };
}
/** Map discovered wallets without converting decimal balance strings to floating point. */
export function mapWallets(data: WalletAvailability): WalletSummary[] {
  return data.wallets.map((wallet) => ({ currency: wallet.currency, available: String(wallet.availableBalance), reserved: String(wallet.reservedBalance) }));
}
/** Search a zero-based page of users, forwarding status and search filters to the service. */
export async function listUsers(query: string, status: string, page: number): Promise<UserPage> {
  const params = new URLSearchParams({ page: String(page), size: '20' });
  if (query.trim()) params.set('query', query.trim());
  if (status !== 'All') params.set('status', status.toUpperCase());
  const result = await request<{ content: ApiUser[]; number: number; totalElements: number; totalPages: number }>(`/api/v1/admin/users?${params}`);
  return { ...result, content: result.content.map(mapUser) };
}
/** Load a single user profile by its service ID. */
export async function getUser(id: string): Promise<UserRecord> {
  return mapUser(await request<ApiUser>(`/api/v1/admin/users/${encodeURIComponent(id)}`));
}
/** Update editable profile fields for the selected local-test user. */
export async function updateProfile(userId: string, values: { firstName: string; lastName: string; phoneNumber: string; countryOfResidence: string; nationality: string }): Promise<UserRecord> {
  const response = await request<ApiUser>('/api/v1/users/me', { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
    body: JSON.stringify({ firstName: values.firstName.trim(), lastName: values.lastName.trim(), phoneNumber: values.phoneNumber.trim() || null,
      countryOfResidence: values.countryOfResidence.trim() || null, nationality: values.nationality.trim() || null }) });
  if (response.userId !== userId) throw new ApiError('The service returned a different user; refresh the profile.');
  return mapUser(response);
}
/** Create a User record; wallet provisioning is a separate request. */
export async function createUser(values: CreateUserFormValues): Promise<UserRecord> {
  const { firstName, lastName, email, phoneNumber, countryOfResidence, nationality } = values;
  return mapUser(await request<ApiUser>('/api/v1/users', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ firstName, lastName, email, phoneNumber: phoneNumber || null,
      countryOfResidence: countryOfResidence || null, nationality: nationality || null }) }));
}
/** Fetch the currencies configured by the Wallet service. */
export async function getCurrencies(): Promise<string[]> {
  return (await request<{ currencies: string[] }>('/internal/wallets/currencies')).currencies;
}
/** Fetch existing wallets and the currencies still available for a user. */
export function getAvailability(userId: string): Promise<WalletAvailability> {
  return request(`/internal/wallets/users/${encodeURIComponent(userId)}/availability`);
}
/** Create the selected wallets, reusing the supplied key and payload for a retry. */
export function createWallets(userId: string, currencies: string[], key: string): Promise<unknown> {
  // Wallet interprets an empty list as all supported currencies; never send it here.
  if (!currencies.length) throw new Error('Select at least one currency.');
  return request(`/internal/wallets/users/${encodeURIComponent(userId)}`, { method: 'POST',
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
/** Identify user-write failures that do not prove whether the service committed. */
export function uncertainUserOutcome(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status === undefined || error.status >= 500 || error.status === 408 || error.status === 429;
}
/** Treat wallet conflicts as unresolved until the existing idempotency key is reconciled. */
export function uncertainOutcome(error: unknown): boolean {
  return uncertainUserOutcome(error) || (error instanceof ApiError && error.status === 409);
}
