import { useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, Stack, Typography } from '@mui/material';
import AccountBalanceWalletOutlinedIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, clearPendingWallet, createWallets, getAvailability, getPendingWallet, savePendingWallet, uncertainOutcome } from '../api/usersApi';
import type { PendingWallet } from '../api/usersApi';
import type { UserRecord } from '../types';
import CreateWalletDialog from './CreateWalletDialog';

/** Render the wallet header and recoverable creation actions for a user. */
export default function CreateWallets({ user, onSuccess, headingId, compact = false }: {
  user: UserRecord;
  onSuccess?: () => void;
  headingId?: string;
  compact?: boolean;
}) {
  const queryClient = useQueryClient();
  const availability = useQuery({ queryKey: ['wallet-availability', user.id], queryFn: () => getAvailability(user.id), retry: false });
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [pending, setPending] = useState<PendingWallet | null>(() => getPendingWallet(user.id));

  /** Submit or replay a wallet attempt, preserving its key when the outcome is uncertain. */
  async function sendAttempt(attempt: PendingWallet) {
    // Block simultaneous submissions and prevent replacing an unresolved request's key.
    if (busyRef.current || (pending && pending.key !== attempt.key)) return;
    busyRef.current = true;
    setError('');
    setBusy(true);
    try {
      // Save before sending so a reload can retry the same command safely.
      savePendingWallet(attempt);
      setPending(attempt);
      await createWallets(attempt.userId, attempt.currencies, attempt.key);
      clearPendingWallet(attempt.userId);
      setPending(null);
      setOpen(false);
      onSuccess?.();
      await queryClient.invalidateQueries({ queryKey: ['wallet-availability', user.id] });
    } catch (cause) {
      if (cause instanceof ApiError && cause.code === 'IDEMPOTENCY_CONFLICT' && cause.message.includes('previously failed')) {
        // The service confirmed that this key failed. Refresh availability before allowing a new attempt.
        try {
          await queryClient.fetchQuery({ queryKey: ['wallet-availability', user.id], queryFn: () => getAvailability(user.id), staleTime: 0 });
          clearPendingWallet(attempt.userId);
          setPending(null);
          setError('The earlier wallet request failed. Availability was refreshed; you can select the missing wallets and try again.');
          setOpen(true);
          return;
        } catch {
          setOpen(false);
          setError('The earlier request failed, but wallet availability could not be refreshed. Retry to reconcile before starting another request.');
          return;
        }
      }
      if (uncertainOutcome(cause) && getPendingWallet(user.id)) setOpen(false);
      if (!uncertainOutcome(cause)) {
        clearPendingWallet(attempt.userId);
        setPending(null);
      }
      setError(cause instanceof Error ? cause.message : 'Wallet creation could not be completed.');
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
    {pending && <Alert severity="warning" sx={{ mt: 1.5, '& .MuiAlert-message': { minWidth: 0, overflowWrap: 'anywhere' } }}>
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
