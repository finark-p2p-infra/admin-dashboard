import { createContext, useContext, useState, type ReactNode } from 'react';
import { useQuery, type QueryKey } from '@tanstack/react-query';
import { Alert, Button } from '@mui/material';
import { Link } from 'react-router-dom';
import { DashboardApiError } from './apiErrors';
import { rehearsal } from '../fullAmount';

const Access = createContext<{ permissions: string[]; deny: () => void } | null>(null);

/** Retire the entire affected view on refusal, including related reads that may still be in flight. */
export function AdminReadAccess({ service, permissions, recheck, children }: {
  service: string; permissions: string[]; recheck: () => void; children: ReactNode;
}) {
  const [denied, setDenied] = useState(false);
  if (denied) return <Alert severity="warning" action={<Button component={Link} to="/account">My account</Button>}>
    {service} access could not be verified. Check your current permissions.
  </Alert>;

  /** Revalidate through the session gate without automatically retrying a refused request. */
  function deny() {
    setDenied(true);
    recheck();
  }
  return <Access.Provider value={{ permissions, deny }}>{children}</Access.Provider>;
}

/** Let a refused command retire the entire view and recheck the session just like a refused read. */
export function useAdminDenial() {
  return useContext(Access)?.deny;
}

/** Require the exact permission for an optional panel independently of its parent page. */
export function useAdminPermission(permission: string) {
  const access = useContext(Access);
  return access ? access.permissions.includes(permission) : rehearsal;
}

/**
 * Bind a query to its own permission. Check manual refetches too, and discard results on unmount.
 * The query key includes the selected filters, page or record ID.
 */
export function useAdminRead<T>(permission: string, queryKey: QueryKey, load: (signal: AbortSignal) => Promise<T>, enabled = true) {
  const access = useContext(Access);
  const allowed = useAdminPermission(permission) && enabled;
  return useQuery({
    queryKey, enabled: allowed, retry: false, gcTime: 0, networkMode: 'always',
    queryFn: async ({ signal }) => {
      if (!allowed) throw new Error('Administrator read unavailable.');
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
