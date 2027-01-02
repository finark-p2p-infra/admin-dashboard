import { useAdminRead } from '../../../shared/http/AdminReadAccess';
import type { AdminSession } from '../../session/sessionApi';
import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import AccountBalanceWalletOutlinedIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, apiMessage, walletGrants, clearPendingWallet, createWallets, getAvailability, getPendingWallet, savePendingWallet, uncertainOutcome, withReference } from '../api/usersApi';
import type { PendingWallet } from '../api/usersApi';
import type { UserRecord } from '../types';
import CreateWalletDialog from './CreateWalletDialog';

/** Present a wallet creation issue once, alongside its recovery action or in the active dialog. */
export default function CreateWallets({ user, session, recheck, onSuccess, headingId, compact = false, initialError = '' }: {
  user: Pick<UserRecord, 'id' | 'name'>;
  session?: AdminSession;
  recheck?: () => void;
  onSuccess?: () => void;
  headingId?: string;
  compact?: boolean;
  initialError?: string;
}) {
  const queryClient = useQueryClient();
  const availability = useAdminRead(walletGrants.balances, ['wallet-availability', user.id],
    signal => getAvailability(user.id, signal));
  const live = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(initialError);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [pending, setPending] = useState<PendingWallet | null>(() => getPendingWallet(user.id, session));

  /** Keep the original key until completion or verified prior failure followed by an availability refresh. */
  async function sendAttempt(attempt: PendingWallet) {
    // Block simultaneous submissions and prevent replacing an unresolved request's key.
    if (busyRef.current || (pending && pending.key !== attempt.key)) return;
    busyRef.current = true;
    setError('');
    setBusy(true);
    try {
      // Save before sending so a reload can retry the same command safely.
      savePendingWallet(attempt, session);
      setPending(attempt);
      await createWallets(attempt.userId, attempt.currencies, attempt.key, session);
      if (!live.current) return;
      clearPendingWallet(attempt.userId, session);
      setPending(null);
      setOpen(false);
      onSuccess?.();
      await queryClient.invalidateQueries({ queryKey: ['wallet-availability', user.id] });
    } catch (cause) {
      if (!live.current) return;
      if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
        recheck?.();
        setOpen(false);
        setError('Wallet access could not be verified. Check your permissions before retrying.');
        return;
      }
      if (cause instanceof ApiError && cause.confirmedRefusal) {
        // The service confirmed that this key failed. Refresh availability before allowing a new attempt.
        try {
          await availability.refetch({ throwOnError: true });
          if (!live.current) return;
          clearPendingWallet(attempt.userId, session);
          setPending(null);
          setError(withReference('The earlier wallet request failed. Availability was refreshed. Select the missing wallets and try again.', cause));
          setOpen(true);
          return;
        } catch {
          setOpen(false);
          setError(withReference('The earlier request failed. Wallet availability could not be refreshed. Retry to reconcile before starting another request.', cause));
          return;
        }
      }
      if (uncertainOutcome(cause)) setOpen(false);
      if (!uncertainOutcome(cause)) {
        clearPendingWallet(attempt.userId, session);
        setPending(null);
      }
      setError(apiMessage(cause, 'Wallet creation could not be completed.'));
    } finally { busyRef.current = false; setBusy(false); }
  }

  return <Box sx={{ mb: compact ? 1.75 : 2.5, minWidth: 0 }}>
    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 0 }}>
        <AccountBalanceWalletOutlinedIcon sx={{ color: 'text.secondary', fontSize: compact ? 20 : 21 }} />
        <Typography id={headingId} variant={compact ? 'subtitle1' : 'h6'} component="h2" fontWeight={700}>Wallet balances</Typography>
      </Stack>
      <Button size="small" variant="outlined" onClick={() => { setError(''); setOpen(true); }} disabled={Boolean(pending) || availability.isPending || availability.isError}>
        Create wallet
      </Button>
    </Box>
    {!open && !pending && error && <Alert severity="warning" sx={{ mt: 1.5, overflowWrap: 'anywhere' }}>{error}</Alert>}
    {!open && pending && <Alert severity="warning" sx={{ mt: 1.5, '& .MuiAlert-message': { minWidth: 0, overflowWrap: 'anywhere' } }}>
      <Typography variant="body2">The result of creating {pending.currencies.join(', ')} wallets needs confirmation. Retry the same request to recover its result.</Typography>
      <Button size="small" disabled={busy} onClick={() => void sendAttempt(pending)}
        sx={busy ? { '&.Mui-disabled': { color: 'text.primary' } } : undefined}
        startIcon={busy ? <CircularProgress size={16} color="inherit" aria-hidden="true" /> : undefined}>
        {busy ? <span role="status" aria-live="polite">Checking…</span> : 'Retry wallet request'}</Button>
      {error && <div>{error}</div>}
    </Alert>}
    <CreateWalletDialog open={open} onClose={() => setOpen(false)} onCreate={(currencies) => sendAttempt({ userId: user.id, currencies, key: crypto.randomUUID() })}
      error={error} isSubmitting={busy} userName={user.name} availableCurrencies={availability.data?.availableCurrencies ?? []} />
  </Box>;
}
