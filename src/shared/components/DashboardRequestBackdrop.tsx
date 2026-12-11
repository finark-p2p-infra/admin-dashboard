import { Backdrop, CircularProgress } from '@mui/material';
import { useIsFetching } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { hasPendingDashboardRequests, subscribeToDashboardRequests } from '../http/dashboardFetchInterceptor';

/** Show one accessible indicator while a dashboard request or data query is in progress. */
export default function DashboardRequestBackdrop() {
  const pendingRequests = useSyncExternalStore(subscribeToDashboardRequests, hasPendingDashboardRequests);
  // Fetch resolves at the response headers. Queries stay active while the response body loads.
  const fetchingQueries = useIsFetching();
  const open = pendingRequests || fetchingQueries > 0;

  return (
    <Backdrop
      open={open}
      slotProps={{ root: { 'aria-hidden': !open } }}
      sx={(theme) => ({
        color: theme.palette.common.white,
        pointerEvents: open ? 'auto' : 'none',
        zIndex: theme.zIndex.modal + 1,
      })}
    >
      <CircularProgress color="inherit" aria-label="Dashboard request in progress" />
    </Backdrop>
  );
}
