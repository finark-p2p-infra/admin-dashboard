import type { AdminSession } from '../session/sessionApi';
import { configurableFeeTypes, FeeApiError, validHistoryReference, type FeeConfiguration, type NewFeeConfiguration } from './api/feesApi';

export type ActivationTarget = Pick<FeeConfiguration, 'type' | 'currency' | 'id'>;
export interface DraftAttempt { key: string; terms: NewFeeConfiguration }

/** The browser scopes sessionStorage to this origin and tab. Never store session credentials. */
export function markerKey(session: AdminSession, action: 'create' | 'activate' | 'rounding') {
  return 'finark.fee.' + action + '.v1.' + session.account.id;
}

/** A blocked or damaged recovery record must never look like permission to submit a fresh command. */
export function readMarker(name: string): string | null {
  try {
    const raw = sessionStorage.getItem(name);
    return raw === null ? null : raw || 'unavailable';
  } catch { return 'unavailable'; }
}

/** Write before dispatch. Never overwrite an outstanding attempt from a previous view. */
export function remember(name: string, raw: string) {
  if (sessionStorage.getItem(name) !== null) throw new Error('Check the outstanding request first.');
  sessionStorage.setItem(name, raw);
}

/** A late result may only retire the request that created this exact marker. */
export function retire(name: string, raw: string) {
  if (sessionStorage.getItem(name) === raw) sessionStorage.removeItem(name);
}

/** Reject corrupted records before rendering them. Fee revalidates all terms and the scoped key on replay. */
export function restoreDraft(raw: string): DraftAttempt | undefined {
  try {
    const { key, terms } = JSON.parse(raw) as DraftAttempt;
    if (typeof key === 'string' && validHistoryReference(key) && configurableFeeTypes.includes(terms.type)
        && terms.status === 'Draft' && ['Percentage', 'Flat'].includes(terms.method)
        && typeof terms.currency === 'string' && /^[A-Z]{3}$/.test(terms.currency)
        && typeof terms.value === 'string' && typeof terms.effectiveFrom === 'string'
        && [terms.minFee, terms.maxFee, terms.effectiveTo].every(v => v === undefined || typeof v === 'string')) {
      return { key, terms };
    }
  } catch { /* A damaged marker requires manual review. */ }
}

/** Read only selectors for recovery. An interrupted approval never supplies a new approval decision. */
export function restoreTarget(raw: string): ActivationTarget | undefined {
  try {
    const { id, currency, type } = JSON.parse(raw);
    if (typeof id === 'string' && validHistoryReference(id) && typeof currency === 'string'
        && /^[A-Z]{3}$/.test(currency) && configurableFeeTypes.includes(type)) return { id, currency, type };
  } catch { /* Never interpolate unreadable storage into a request. */ }
}

/** Ask the session gate to retire inaccessible controls or data after a refusal. */
export function checkAccess(error: unknown, recheck: () => void) {
  if (error instanceof FeeApiError && (error.status === 401 || error.status === 403)) recheck();
}
