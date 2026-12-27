import { useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowForwardRounded, CompareArrowsRounded, RefreshRounded } from '@mui/icons-material';
import { Box, Button, CircularProgress, Paper, Stack, Typography } from '@mui/material';
import { readSession, submitLogout, type AdminSession } from './sessionApi';

const logoutEvent = 'p2p-admin.logout';
const start = '/oauth2/authorization/admin-gateway';
type State = 'checking' | 'unavailable' | 'signed-out' | 'leaving';

/** Keep credential entry on Identity and give temporary failures a local retry action. */
function Entry({ state, retry }: { state: State; retry?: () => void }) {
  const failed = state === 'unavailable';
  const signedOut = state === 'signed-out';
  return (
    <Box component="main" sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 2 }}>
      <Paper variant="outlined" sx={{ width: '100%', maxWidth: 422, borderRadius: 3, overflow: 'hidden' }}>
        <Stack direction="row" alignItems="center" spacing={1.5} sx={{ bgcolor: '#101a39', color: '#fff', p: 3 }}>
          <Box sx={{ bgcolor: '#625fea', borderRadius: 1.2, p: 1, display: 'flex' }}><CompareArrowsRounded /></Box>
          <Typography variant="h6">P2P Ops</Typography>
        </Stack>
        <Stack spacing={2} sx={{ p: { xs: 3, sm: 4 } }} aria-live="polite">
          <Typography variant="h5" component="h1">
            {failed ? 'Session unavailable' : signedOut ? 'Admin dashboard' :
              state === 'leaving' ? 'Signing out…' : 'Checking session…'}
          </Typography>
          {signedOut ? <>
            <Typography color="text.secondary">Sign in with your administrator account to continue.</Typography>
            <Button size="large" href={start} variant="contained" endIcon={<ArrowForwardRounded />}>Sign in</Button>
          </> : failed ? <>
            <Typography color="text.secondary">We couldn't verify your session. Check your connection and try again.</Typography>
            <Button variant="contained" onClick={retry} startIcon={<RefreshRounded />}>Try again</Button>
          </> : <CircularProgress size={24} aria-label="Please wait" />}
        </Stack>
      </Paper>
    </Box>
  );
}

interface SessionContent {
  children: (session: AdminSession, signOut: () => void, recheck: () => void) => React.ReactNode;
}

/** Allow a refused business read to recheck the current session immediately. Unmounting retires its result. */
function CheckedSession({ children, leave }: SessionContent & { leave: (csrf: string) => void }) {
  const visit = useId();
  const { data, isFetching, refetch } = useQuery({
    queryKey: ['gateway-session', visit],
    queryFn: ({ signal }) => readSession(signal),
    retry: false, gcTime: 0, networkMode: 'always',
    refetchInterval: query => query.state.data?.status === 'authenticated' ? 30_000 : false,
    refetchOnWindowFocus: false,
  });
  if (!data || (isFetching && data.status !== 'authenticated')) return <Entry state="checking" />;
  if (data.status !== 'authenticated') return <Entry state={data.status} retry={() => void refetch()} />;
  return children(data.session, () => leave(data.session.csrf), refetch);
}

/** Discard the whole authenticated tree on logout, page suspension or tab changes, including in-flight queries. */
export function SessionGate({ children }: SessionContent) {
  const [phase, setPhase] = useState<'active' | 'hidden' | 'signed-out' | 'leaving'>(
    document.hidden ? 'hidden' : 'active',
  );
  const channel = useRef<BroadcastChannel | null>(null);

  useEffect(() => {
    const bus = typeof BroadcastChannel === 'function' ? new BroadcastChannel(logoutEvent) : null;
    channel.current = bus;
    /** A sibling tab can only remove access. Granting it always requires a new Gateway check. */
    function signedOut() {
      setPhase('signed-out');
    }
    /** Support browsers where BroadcastChannel is unavailable without storing account or token data. */
    function storage(event: StorageEvent) {
      if (event.key === logoutEvent && event.newValue) signedOut();
    }
    /** Remove the old DOM before a browser can freeze it in the back-forward cache. */
    function hide() {
      flushSync(() => setPhase(current => current === 'signed-out' ? current : 'hidden'));
    }
    /** A restored document and a visible tab must obtain a fresh session. */
    function resume() {
      if (document.hidden) hide();
      else setPhase(current => current === 'hidden' ? 'active' : current);
    }
    bus?.addEventListener('message', signedOut);
    window.addEventListener('storage', storage);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      bus?.close();
      channel.current = null;
      window.removeEventListener('storage', storage);
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, []);

  /** Clear both this tab and siblings before navigation. Only the Gateway can confirm remote logout. */
  function leave(csrf: string) {
    flushSync(() => setPhase('leaving'));
    if (channel.current) channel.current.postMessage('logout');
    else {
      try {
        localStorage.setItem(logoutEvent, String(Date.now()));
        localStorage.removeItem(logoutEvent);
      } catch {
        // Restricted storage still permits same-origin logout and session rechecks.
      }
    }
    submitLogout(csrf);
  }

  if (phase !== 'active') return <Entry state={phase === 'hidden' ? 'checking' : phase} />;
  return <CheckedSession leave={leave}>{children}</CheckedSession>;
}
