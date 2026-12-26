import { useEffect, useState } from 'react';
import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import CheckCircleOutlineRounded from '@mui/icons-material/CheckCircleOutlineRounded';
import FingerprintRounded from '@mui/icons-material/FingerprintRounded';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import LogoutRounded from '@mui/icons-material/LogoutRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import ShieldOutlined from '@mui/icons-material/ShieldOutlined';
import VerifiedUserOutlined from '@mui/icons-material/VerifiedUserOutlined';
import { Box, Button, Paper, Stack, Typography } from '@mui/material';
import LoadingStatus from '../../shared/components/LoadingStatus';
import type { AccountState } from './api/session';

interface SignInEntryProps {
  result: AccountState;
  onRetry: () => void;
  onSignOut?: () => void;
}

const screens = {
  welcome: ['Administrator sign-in', 'Use your email and password, then confirm your identity with a passkey or security key.'],
  checking: ['Administrator sign-in', 'Checking your session…'],
  verified: ['My account', 'You’re signed in.'],
  expired: ['Session ended', 'Your session has ended. Sign in to continue.'],
  unavailable: ['Session unavailable', 'We couldn’t verify your session. Please try again.'],
  throttled: ['Session unavailable', 'Too many session checks. Try again when the countdown ends.'],
  'login-changed': ['Check your session', 'Your login has changed. Open the current session to continue.'],
  'signing-out': ['Administrator sign-out', 'Signing out…'],
  'signed-out': ['You’re signed out', 'Your session has ended. You can close this tab or sign in again.'],
  'logout-pending': ['Sign-out pending', 'This login is blocked. We’re still waiting for confirmation that the session has ended.'],
  'logout-uncertain': ['Sign-out unconfirmed', 'We couldn’t confirm sign-out. Your previous session may still be active.'],
  'logout-blocked': ['Account hidden', 'Another tab requested sign-out. This tab can’t confirm the result. Your previous session may still be active.'],
  'logout-waiting': ['Account hidden', 'Sign-out requested in another tab…'],
} satisfies Record<AccountState['state'], [string, string]>;

/** Display the remaining delay without announcing every second or starting a session request. */
function RetryDelay({ until }: { until: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.ceil((until - now) / 1000);
  return seconds > 0 ? <span aria-hidden="true">&nbsp;({seconds}s)</span> : null;
}

/** Give every account state the same decorative backdrop without fetching images or fonts. */
function Backdrop() {
  return (
    <Box component="svg" aria-hidden="true" viewBox="0 0 1440 420" preserveAspectRatio="none"
      sx={{ position: 'absolute', inset: 'auto 0 0', width: '100%', height: '48%', pointerEvents: 'none',
        color: 'primary.main', opacity: 0.12, fill: 'none', stroke: 'currentColor' }}>
      {Array.from({ length: 22 }, (_, i) => (
        <path key={i} d={'M-10 ' + (80 + 12 * i) + ' C380 ' + (40 + 14 * i) + ' 570 ' + (650 - 9 * i)
          + ' 1010 ' + (290 + 6 * i) + ' S1390 ' + (70 + 14 * i) + ' 1480 ' + (50 + 12 * i)} />
      ))}
    </Box>
  );
}

/** Render only verified labels. Labels never create navigation or grant business actions. */
function AssignedRoles({ roles }: { roles: readonly string[] }) {
  return (
    <Stack spacing={1.25}>
      <Typography component="h2" variant="subtitle2" fontWeight={650} id="assigned-roles">Assigned roles</Typography>
      {roles.length ? (
        <Stack component="ul" role="list" aria-labelledby="assigned-roles" spacing={1}
          sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {roles.map(role => (
            <Stack key={role} component="li" direction="row" alignItems="center" spacing={1.5}
              sx={{ border: 1, borderColor: 'divider', bgcolor: 'background.default', borderRadius: 1.2, p: 1.6 }}>
              <ShieldOutlined color="primary" fontSize="small" />
              <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere', minWidth: 0 }}>{role}</Typography>
            </Stack>
          ))}
        </Stack>
      ) : <Typography variant="body2" color="text.secondary">No roles assigned</Typography>}
    </Stack>
  );
}

/** Present one session decision with a keyboard-accessible next action. Identity owns credential entry. */
export default function SignInEntry({ result, onRetry, onSignOut }: SignInEntryProps) {
  const { state } = result;
  const [heading, message] = screens[state];
  const pending = state === 'checking' || state === 'signing-out' || state === 'logout-waiting';
  const retry = state === 'unavailable' || state === 'throttled';
  const signInAgain = state === 'logout-pending' || state === 'logout-uncertain' || state === 'logout-blocked';
  const alert = state === 'unavailable' || state === 'expired' || state === 'login-changed'
    || state === 'logout-uncertain' || state === 'logout-blocked';
  const Icon = state === 'verified' ? VerifiedUserOutlined : state === 'signed-out' ? CheckCircleOutlineRounded
    : state === 'welcome' || state === 'checking' ? FingerprintRounded : InfoOutlined;

  useEffect(() => {
    document.title = heading + ' | Finark';
  }, [heading]);

  return (
    <Box component="main" aria-labelledby="account-heading" sx={theme => ({
      minHeight: '100dvh', display: 'grid', placeItems: 'center', px: 2, py: 5, position: 'relative',
      background: theme.palette.mode === 'dark'
        ? 'radial-gradient(ellipse at 50% 0%, #25274e, #101522 75%)'
        : 'radial-gradient(ellipse at 50% 0%, #e9e9ff, #f7f8fc 76%)',
      '& .MuiButton-root': { minHeight: 48, fontSize: '1rem', borderRadius: 1.2 },
      '& .MuiButton-root.Mui-disabled': { bgcolor: 'action.hover', color: 'text.secondary' },
      '& .MuiButton-root .MuiTouchRipple-root': { display: 'none' },
      '& .MuiButton-root:focus-visible': { outline: '3px solid', outlineColor: 'primary.main', outlineOffset: 4 },
    })}>
      <Backdrop />
      <Stack spacing={3.5} sx={{ position: 'relative', width: '100%', maxWidth: 452, minWidth: 0 }}>
        <Stack direction="row" alignItems="center" justifyContent="center" spacing={1.25}>
          <Box component="svg" viewBox="0 0 36 36" aria-hidden="true" sx={{ width: 34, fill: 'currentColor', color: 'primary.main' }}>
            <path d="M3 10 10 3h24l-7 7H3Zm0 11 7-7h17l-7 7H3Zm0 11 7-7h7l-7 7H3Z" />
          </Box>
          <Typography variant="h5" component="span" sx={{ fontWeight: 800, letterSpacing: '-0.045em' }}>Finark</Typography>
          <Typography variant="body2" component="span" sx={{ pl: 1.5, borderLeft: 1, borderColor: 'text.disabled', fontWeight: 500 }}>
            Admin workspace
          </Typography>
        </Stack>
        <Paper variant="outlined" sx={{ borderRadius: 2.4, p: { xs: 3, sm: 4.5 },
          boxShadow: '0 18px 50px -22px rgba(21, 25, 75, 0.25), 0 3px 8px rgba(21, 25, 75, 0.03)' }}>
          <Stack spacing={3.5}>
            <Stack spacing={1.25} alignItems="flex-start">
              <Box sx={theme => ({
                display: 'grid', placeItems: 'center', width: 56, height: 56, borderRadius: 1.6,
                color: 'primary.main', bgcolor: theme.palette.mode === 'dark' ? '#30345c' : 'primary.light',
              })}>
                <Icon sx={{ fontSize: 32 }} />
              </Box>
              <Typography component="h1" id="account-heading" variant="h4" sx={{ pt: 1.25 }}>{heading}</Typography>
              {pending ? <LoadingStatus label={message} /> : (
                <Typography role={alert ? 'alert' : 'status'} sx={theme => ({
                  color: theme.palette.mode === 'dark' ? 'text.secondary' : '#536079', lineHeight: 1.55,
                })}>{message}</Typography>
              )}
            </Stack>
            {result.state === 'verified' && <AssignedRoles roles={result.roles} />}
            {!pending && (
              <Stack spacing={1.5}>
                {state === 'login-changed' && (
                  <Button component="a" href="/" target="_top" variant="contained">Open current session</Button>
                )}
                {(state === 'welcome' || state === 'signed-out' || state === 'expired' || signInAgain) && (
                  <Button component="a" href="/sign-in" target="_top" referrerPolicy="no-referrer"
                    variant="contained" endIcon={<ArrowForwardRounded />}>
                    {signInAgain ? 'Sign in again' : 'Sign in'}
                  </Button>
                )}
                {retry && (
                  <Button variant="contained" disabled={state === 'throttled'} onClick={onRetry} startIcon={<RefreshRounded />}>
                    Try again{result.state === 'throttled' && <RetryDelay until={result.retryAt} />}
                  </Button>
                )}
                {onSignOut && (state === 'verified' || retry) && (
                  <Button variant="outlined" onClick={onSignOut} startIcon={<LogoutRounded />}>Sign out</Button>
                )}
              </Stack>
            )}
          </Stack>
        </Paper>
      </Stack>
    </Box>
  );
}
