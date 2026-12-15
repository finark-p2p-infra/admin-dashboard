import { confirmExchange, ExchangeApiError, ReceivingWalletRefusal, UnusedQuoteExpiry, type ExchangeResult } from './exchangesApi';

const legacyKey = 'p2p-exchange-confirmation-v1';
const keyPrefix = 'p2p-exchange-confirmation-v2:';
const finalStatuses = new Set(['SETTLED', 'PARTIALLY_SETTLED', 'UNMATCHED']);

export interface SavedConfirmation {
  userId: string;
  quoteId: string;
  key: string;
  batchId?: string;
}

export type ConfirmationOutcome =
  | { kind: 'reported'; result: ExchangeResult }
  | { kind: 'uncertain'; message: string; quoteId: string }
  | { kind: 'rejected'; message: string; retryKey?: string };

/** Read the original replay identity from either storage format, ignoring old completed exchanges. */
function readConfirmation(storageKey: string): SavedConfirmation | undefined {
  const raw = localStorage.getItem(storageKey);
  if (!raw) return;
  try {
    const saved = JSON.parse(raw) as Partial<SavedConfirmation> & { result?: Partial<ExchangeResult> };
    if (typeof saved?.userId !== 'string' || typeof saved.quoteId !== 'string' || typeof saved.key !== 'string') return;
    if (storageKey === legacyKey && finalStatuses.has(saved.result?.status ?? '')) return;
    const batchId = storageKey === legacyKey ? saved.result?.batchId : saved.batchId;
    return { userId: saved.userId, quoteId: saved.quoteId, key: saved.key, batchId: typeof batchId === 'string' ? batchId : undefined };
  } catch {
    return;
  }
}

/** List confirmations saved in this browser, including an unresolved confirmation from the old form. */
export function savedExchangeConfirmations(): SavedConfirmation[] {
  try {
    const confirmations = new Map<string, SavedConfirmation>();
    const legacy = readConfirmation(legacyKey);
    if (legacy) confirmations.set(legacy.quoteId, legacy);
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      const saved = key?.startsWith(keyPrefix) ? readConfirmation(key) : undefined;
      if (saved) confirmations.set(saved.quoteId, saved);
    }
    return [...confirmations.values()];
  } catch {
    return [];
  }
}

/** Recheck both saved identities before removal. An unused expiry may also retire a legacy-only request. */
function clearConfirmation(confirmation: SavedConfirmation, decision: 'refused' | 'expired' | 'finished'): boolean {
  if (decision !== 'finished' && confirmation.batchId !== undefined) return false;
  const storageKey = keyPrefix + confirmation.quoteId;
  const matches: string[] = [];
  for (const slot of [legacyKey, storageKey]) {
    const raw = localStorage.getItem(slot);
    if (raw === null) continue;
    // The legacy slot is shared by every quote. Never remove a receipt or a replacement from another tab.
    let stored: Partial<SavedConfirmation>;
    try { stored = JSON.parse(raw); } catch {
      // An unreadable legacy slot does not identify this quote. Leave it alone.
      if (slot === legacyKey) continue;
      return false;
    }
    if (slot === legacyKey && stored?.quoteId !== confirmation.quoteId) continue;
    if (stored?.userId !== confirmation.userId || stored.quoteId !== confirmation.quoteId || stored.key !== confirmation.key) {
      if (slot === legacyKey && decision !== 'expired') continue;
      return false;
    }
    if (decision !== 'finished' && Object.keys(stored).some(field => !['userId', 'quoteId', 'key'].includes(field))) return false;
    matches.push(slot);
  }
  if (decision === 'refused' && !matches.includes(storageKey)) return false;
  for (const slot of matches) localStorage.removeItem(slot);
  return matches.length > 0;
}

/** Only retire a proven refusal after checking the saved identity. A refused replay cannot disprove prior acceptance. */
async function executeConfirmation(confirmation: SavedConfirmation, replay: boolean): Promise<ConfirmationOutcome> {
  let result: ExchangeResult;
  try {
    result = await confirmExchange(confirmation.userId, confirmation.key, confirmation.quoteId, confirmation.batchId);
  } catch (error) {
    if (!(error instanceof UnusedQuoteExpiry || error instanceof ReceivingWalletRefusal)) {
      const message = error instanceof ExchangeApiError ? error.message : 'Unable to confirm exchange.';
      return { kind: 'uncertain', message: `Confirmation outcome unknown. ${message}`, quoteId: confirmation.quoteId };
    }
    let cleared = false;
    if (!replay || error instanceof UnusedQuoteExpiry) {
      try { cleared = clearConfirmation(confirmation, error instanceof UnusedQuoteExpiry ? 'expired' : 'refused'); }
      catch { /* Keep unresolved evidence. */ }
    }
    if (!cleared) {
      return { kind: 'uncertain', quoteId: confirmation.quoteId,
        message: `Confirmation outcome unknown. Reference ${error.reference}` };
    }
    if (error instanceof ReceivingWalletRefusal) return { kind: 'rejected', message: error.message, retryKey: confirmation.key };
    return { kind: 'rejected', message: error.message };
  }
  try {
    if (finalStatuses.has(result.status)) clearConfirmation(confirmation, 'finished');
    else localStorage.setItem(keyPrefix + confirmation.quoteId, JSON.stringify({ ...confirmation, batchId: result.batchId }));
  } catch { /* The original identity is enough to replay and find the exchange again. */ }
  return { kind: 'reported', result };
}

/** Persist before sending. Preserve the original identity if already saved or unreadable. */
export async function submitExchangeConfirmation(userId: string, quoteId: string, retryKey?: string): Promise<ConfirmationOutcome> {
  let confirmation: SavedConfirmation;
  try {
    const storageKey = keyPrefix + quoteId;
    const legacy = readConfirmation(legacyKey);
    const current = readConfirmation(storageKey);
    if (localStorage.getItem(storageKey) !== null && current?.quoteId !== quoteId) {
      return { kind: 'uncertain', quoteId, message: 'Unable to verify the saved confirmation. Check browser storage.' };
    }
    const saved = current ?? (legacy?.quoteId === quoteId ? legacy : undefined);
    if (saved) {
      if (saved.userId !== userId) return { kind: 'rejected', message: 'The saved quote belongs to a different user.' };
      return executeConfirmation(saved, true);
    }
    confirmation = { userId, quoteId, key: retryKey ?? crypto.randomUUID() };
    localStorage.setItem(storageKey, JSON.stringify(confirmation));
  } catch {
    return { kind: 'rejected', message: 'Unable to save the confirmation. Check browser storage and try again.' };
  }
  return executeConfirmation(confirmation, false);
}

/** Replay an unresolved confirmation with the same user, quote and idempotency key. */
export function resumeExchangeConfirmation(confirmation: SavedConfirmation): Promise<ConfirmationOutcome> {
  return executeConfirmation(confirmation, true);
}
