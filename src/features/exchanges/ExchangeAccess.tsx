import { createContext, useContext, useState, type ReactNode } from 'react';
import { useQuery, type QueryKey } from '@tanstack/react-query';
import { Alert, Button } from '@mui/material';
import { Link } from 'react-router-dom';
import { DashboardApiError } from '../../shared/http/apiErrors';
import { rehearsal } from './api/exchangeRead';

export const exchangeGrants = {
  offers: 'exchange.offers.read', capacity: 'exchange.capacity.read',
  batches: 'exchange.batches.read', cases: 'exchange.cases.read',
  transactions: 'exchange.transactions.read', fees: 'exchange.fees.read',
} as const;
type Read = keyof typeof exchangeGrants;

const Access = createContext<{ permissions: string[]; deny: () => void } | null>(null);

/** Retire the entire affected view on refusal, including related reads that may still be in flight. */
export function ExchangeAccess({ permissions, recheck, children }: {
  permissions: string[]; recheck: () => void; children: ReactNode;
}) {
  const [denied, setDenied] = useState(false);
  if (denied) return <Alert severity="warning" action={<Button component={Link} to="/account">My account</Button>}>
    Exchange access could not be verified. Check your current permissions.
  </Alert>;

  /** Revalidate through the session gate without automatically retrying a refused request. */
  function deny() {
    setDenied(true);
    recheck();
  }
  return <Access.Provider value={{ permissions, deny }}>{children}</Access.Provider>;
}

/** Require the exact permission for an optional panel independently of its parent page. */
export function useExchangePermission(read: Read) {
  const access = useContext(Access);
  return access ? access.permissions.includes(exchangeGrants[read]) : rehearsal;
}

/**
 * Bind a query to its own permission. Check manual refetches too, and discard results on unmount.
 * The query key includes the selected filters, page or record ID.
 */
export function useExchangeRead<T>(read: Read, queryKey: QueryKey, load: (signal: AbortSignal) => Promise<T>, enabled = true) {
  const access = useContext(Access);
  const allowed = useExchangePermission(read) && enabled;
  return useQuery({
    queryKey, enabled: allowed, retry: false, gcTime: 0, networkMode: 'always',
    queryFn: async ({ signal }) => {
      if (!allowed) throw new Error('Exchange read unavailable.');
      try {
        const value = await load(signal);
        signal.throwIfAborted();
        return value;
      } catch (error) {
        if (!signal.aborted && error instanceof DashboardApiError
            && (error.status === 401 || error.status === 403 || error.code === 'SESSION_UNAVAILABLE')) access?.deny();
        throw error;
      }
    },
  });
}
