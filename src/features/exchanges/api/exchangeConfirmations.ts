import { confirmExchange, ReceivingWalletRefusal, uncertainExchangeOutcome, type ExchangeResult } from './exchangesApi';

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

/** Return false if another tab replaced the request or recorded acceptance before a refusal arrived. */
function clearConfirmation(confirmation: SavedConfirmation, decision: 'refused' | 'finished'): boolean {
  const storageKey = keyPrefix + confirmation.quoteId;
  const current = readConfirmation(storageKey);
  if (current && (current.userId !== confirmation.userId || current.quoteId !== confirmation.quoteId
      || current.key !== confirmation.key)) return false;
  if (decision === 'refused' && (!current || current.batchId !== undefined)) return false;
  const legacy = readConfirmation(legacyKey);
  if (legacy?.quoteId === confirmation.quoteId && legacy.key === confirmation.key) localStorage.removeItem(legacyKey);
  if (current) localStorage.removeItem(storageKey);
  return true;
}

/** Retain unknown submissions for replay. A fresh wallet refusal leaves only the active draft retryable. */
async function executeConfirmation(confirmation: SavedConfirmation, replay: boolean): Promise<ConfirmationOutcome> {
  let result: ExchangeResult;
  try {
    result = await confirmExchange(confirmation.userId, confirmation.key, confirmation.quoteId);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to confirm exchange.';
    if (replay || uncertainExchangeOutcome(error)) {
      return { kind: 'uncertain', message: `Confirmation outcome unknown. ${message}`, quoteId: confirmation.quoteId };
    }
    let cleared = false;
    try { cleared = clearConfirmation(confirmation, 'refused'); } catch { /* The saved outcome cannot be verified. */ }
    if (!cleared) return { kind: 'uncertain', quoteId: confirmation.quoteId,
      message: `Confirmation outcome unknown. Check the latest result for quote ${confirmation.quoteId}.` };
    if (error instanceof ReceivingWalletRefusal) return { kind: 'rejected', message, retryKey: confirmation.key };
    return { kind: 'rejected', message };
  }
  try {
    if (finalStatuses.has(result.status)) clearConfirmation(confirmation, 'finished');
    else localStorage.setItem(keyPrefix + confirmation.quoteId, JSON.stringify({ ...confirmation, batchId: result.batchId }));
  } catch { /* The original identity is enough to replay and find the exchange again. */ }
  return { kind: 'reported', result };
}

/** Persist before sending. An unresolved submission takes precedence over a refused draft's retry key. */
export async function submitExchangeConfirmation(userId: string, quoteId: string, retryKey?: string): Promise<ConfirmationOutcome> {
  let confirmation: SavedConfirmation;
  try {
    const storageKey = keyPrefix + quoteId;
    const legacy = readConfirmation(legacyKey);
    const saved = readConfirmation(storageKey) ?? (legacy?.quoteId === quoteId ? legacy : undefined);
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
