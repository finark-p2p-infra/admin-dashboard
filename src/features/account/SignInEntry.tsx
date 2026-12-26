import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import CompareArrowsRounded from '@mui/icons-material/CompareArrowsRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import { Box, Button, Paper, Stack, Typography } from '@mui/material';
import LoadingStatus from '../../shared/components/LoadingStatus';

interface SignInEntryProps {
  state: 'checking' | 'signed-out' | 'unavailable' | 'verified';
  onRetry: () => void;
}

const headings = {
  checking: 'Administrator sign-in',
  'signed-out': 'You’re signed out',
  unavailable: 'Session unavailable',
  verified: 'My account',
};

/**
 * Show only the current session check outcome. Sign-in leaves this page for the hosted flow.
 * @param state Result supplied by the entry's session check.
 * @param onRetry Request a fresh check after a temporary failure.
 */
export default function SignInEntry({ state, onRetry }: SignInEntryProps) {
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
            {state === 'verified' && (
              <Typography role="status" color="text.secondary">You’re signed in.</Typography>
            )}
          </Stack>
          {state === 'signed-out' && (
            <Button component="a" href="/sign-in" target="_top" referrerPolicy="no-referrer"
              variant="contained" size="large" endIcon={<ArrowForwardRounded />}>
              Sign in
            </Button>
          )}
          {state === 'unavailable' && (
            <Button variant="contained" size="large" onClick={onRetry} startIcon={<RefreshRounded />}>
              Try again
            </Button>
          )}
        </Stack>
      </Paper>
    </Box>
  );
}
