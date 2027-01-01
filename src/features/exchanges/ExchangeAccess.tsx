import type { QueryKey } from '@tanstack/react-query';
import { useAdminPermission, useAdminRead } from '../../shared/http/AdminReadAccess';

export const exchangeGrants = {
  offers: 'exchange.offers.read', capacity: 'exchange.capacity.read',
  batches: 'exchange.batches.read', cases: 'exchange.cases.read',
  transactions: 'exchange.transactions.read', fees: 'exchange.fees.read',
} as const;
type Read = keyof typeof exchangeGrants;

/** Check the exact Exchange grant before rendering a dependent panel. */
export function useExchangePermission(read: Read) {
  return useAdminPermission(exchangeGrants[read]);
}

/** Bind an Exchange query and its abort signal to the named permission and current selection. */
export function useExchangeRead<T>(read: Read, queryKey: QueryKey, load: (signal: AbortSignal) => Promise<T>, enabled = true) {
  return useAdminRead(exchangeGrants[read], queryKey, load, enabled);
}
