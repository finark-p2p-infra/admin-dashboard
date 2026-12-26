import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import CompareArrowsRounded from '@mui/icons-material/CompareArrowsRounded';
import LogoutRounded from '@mui/icons-material/LogoutRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import { Box, Button, Paper, Stack, Typography } from '@mui/material';
import LoadingStatus from '../../shared/components/LoadingStatus';
import type { AccountState } from './api/session';

interface SignInEntryProps {
  result: AccountState;
  onRetry: () => void;
  onSignOut?: () => void;
}

const headings = {
  checking: 'Administrator sign-in',
  'signed-out': 'You’re signed out',
  'signing-out': 'Administrator sign-out',
  'logout-pending': 'Sign-out pending',
  'logout-uncertain': 'Sign-out unconfirmed',
  'logout-blocked': 'Account hidden',
  'logout-waiting': 'Account hidden',
  'login-changed': 'Check your session',
  unavailable: 'Session unavailable',
  throttled: 'Session unavailable',
  verified: 'My account',
};

/**
 * Show only the current session or sign-out outcome. Sign-in leaves this page for the hosted flow.
 * @param result Current state. Only a verified result supplies role labels.
 * @param onRetry Request a fresh session check after any Gateway delay expires.
 * @param onSignOut Start sign-out when the current page has a bound proof.
 */
export default function SignInEntry({ result, onRetry, onSignOut }: SignInEntryProps) {
  const { state } = result;
  const signInAgain = state === 'logout-pending' || state === 'logout-uncertain' || state === 'logout-blocked';
  return (
    <Box component="main" sx={{ minHeight: '100dvh', display: 'grid', placeItems: 'center', p: 2 }}>
      <Paper variant="outlined" sx={{ width: '100%', maxWidth: 424, borderRadius: 2, overflow: 'hidden' }}>
        <Stack direction="row" alignItems="center" spacing={1.5}
          sx={{ bgcolor: '#101a39', color: '#fff', px: { xs: 3, sm: 4 }, py: 3 }}>
          <Box sx={{ display: 'grid', placeItems: 'center', bgcolor: '#625fea', borderRadius: '11px', width: 38, height: 38 }}>
            <CompareArrowsRounded fontSize="small" />
          </Box>
          <Box>
            <Typography sx={{ fontWeight: 750, fontSize: 18, lineHeight: 1.15, letterSpacing: '-0.03em' }}>
              P2P Ops
            </Typography>
            <Typography variant="caption" sx={{ color: '#a1abc5' }}>Admin workspace</Typography>
          </Box>
        </Stack>
        <Stack spacing={3} sx={{ p: { xs: 3, sm: 4 } }}>
          <Stack spacing={1.5}>
            <Typography component="h1" variant="h4">{headings[state]}</Typography>
            {state === 'checking' && <LoadingStatus label="Checking your session…" />}
            {state === 'signing-out' && <LoadingStatus label="Signing out…" />}
            {state === 'logout-pending' && (
              <Typography role="status" color="text.secondary">
                This login is blocked. We’re still waiting for confirmation that the session has ended.
              </Typography>
            )}
            {state === 'logout-uncertain' && (
              <Typography role="alert" color="text.secondary">
                We couldn’t confirm sign-out. Your previous session may still be active.
              </Typography>
            )}
            {state === 'logout-waiting' && <LoadingStatus label="Sign-out requested in another tab…" />}
            {state === 'login-changed' && (
              <Typography role="alert" color="text.secondary">
                We couldn’t match this page to the current login. Open a fresh page to continue.
              </Typography>
            )}
            {state === 'logout-blocked' && (
              <Typography role="alert" color="text.secondary">
                Sign-out was requested. This tab can’t confirm the result. Your previous session may still be active.
              </Typography>
            )}
            {state === 'signed-out' && (
              <Typography role="status" color="text.secondary">
                Sign in with your administrator account to continue.
              </Typography>
            )}
            {state === 'unavailable' && (
              <Typography role="alert" color="text.secondary">
                We couldn’t verify your session. Please try again.
              </Typography>
            )}
            {state === 'throttled' && (
              <Typography role="status" color="text.secondary">
                Too many session checks. Please wait until Try again is available.
              </Typography>
            )}
            {state === 'verified' && (
              <Typography role="status" color="text.secondary">You’re signed in.</Typography>
            )}
          </Stack>
          {result.state === 'verified' && (
            <Stack spacing={1} sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>
              <Typography component="h2" variant="subtitle2" id="assigned-roles">Assigned roles</Typography>
              {result.roles.length ? (
                <Box component="ul" role="list" aria-labelledby="assigned-roles"
                  sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, listStyle: 'none', m: 0, p: 0 }}>
                  {result.roles.map(role => (
                    <Typography key={role} component="li" variant="body2"
                      sx={{ color: 'primary.main', bgcolor: 'action.hover', fontWeight: 600,
                        borderRadius: 1, px: 1.5, py: 0.75, overflowWrap: 'anywhere' }}>
                      {role}
                    </Typography>
                  ))}
                </Box>
              ) : (
                <Typography variant="body2" color="text.secondary">No roles assigned</Typography>
              )}
            </Stack>
          )}
          {state === 'login-changed' && (
            <Button component="a" href="/" target="_top" variant="contained" size="large">
              Open current session
            </Button>
          )}
          {(state === 'signed-out' || signInAgain) && (
            <Button component="a" href="/sign-in" target="_top" referrerPolicy="no-referrer"
              variant="contained" size="large" endIcon={<ArrowForwardRounded />}>
              {signInAgain ? 'Sign in again' : 'Sign in'}
            </Button>
          )}
          {(state === 'unavailable' || state === 'throttled') && (
            <Button variant="contained" size="large" disabled={state === 'throttled'}
              onClick={onRetry} startIcon={<RefreshRounded />}>
              Try again
            </Button>
          )}
          {onSignOut && (state === 'verified' || state === 'unavailable' || state === 'throttled') && (
            <Button variant={state === 'verified' ? 'contained' : 'outlined'} size="large"
              onClick={onSignOut} startIcon={<LogoutRounded />}>
              Sign out
            </Button>
          )}
        </Stack>
      </Paper>
    </Box>
  );
}
