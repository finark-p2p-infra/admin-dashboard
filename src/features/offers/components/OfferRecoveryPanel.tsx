import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography,
} from '@mui/material';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { getAvailability } from '../../users-wallets/api/usersApi';
import {
  getInactiveOfferFunds, getOfferRecovery, isNonnegativeDecimal, isPositiveDecimal, OfferApiError,
  resumeOfferRecovery, startOfferRecovery, uncertainOutcome,
  type Offer, type OfferFundRecovery,
} from '../api/offersApi';

type Attempt = { kind: 'start'; key: string } | { kind: 'operation'; recoveryId: string };
type SavedAttempt = { attempt: Attempt | null; unavailable: boolean };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Restore only a valid operation identity for the currently selected offer. */
function readAttempt(storageKey: string): SavedAttempt {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return { attempt: null, unavailable: false };
    const value = JSON.parse(raw) as Partial<Record<'kind' | 'key' | 'recoveryId', unknown>> | null;
    if (value?.kind === 'start' && typeof value.key === 'string' && uuid.test(value.key)) {
      return { attempt: { kind: 'start', key: value.key }, unavailable: false };
    }
    if (value?.kind === 'operation' && typeof value.recoveryId === 'string' && uuid.test(value.recoveryId)) {
      return { attempt: { kind: 'operation', recoveryId: value.recoveryId }, unavailable: false };
    }
  } catch { /* An unreadable attempt must not be overwritten by a fresh key. */ }
  return { attempt: null, unavailable: true };
}

/** Display each amount exactly as the service reported it. */
function FundsAmount({ label, amount, currency }: { label: string; amount: string; currency: string }) {
  return <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={2}>
    <Typography variant="body2" color="text.secondary">{label}</Typography>
    <Typography variant="body2" fontWeight={650} textAlign="right" sx={{ overflowWrap: 'anywhere' }}>
      {amount} {currency}
    </Typography>
  </Stack>;
}

/** Describe an operation's recorded outcome without inferring a payout from an HTTP response. */
function RecoveryResult({ value }: { value: OfferFundRecovery }) {
  const text = value.status === 'PENDING'
    ? `Wallet confirmation is pending for ${value.amount} ${value.currency}.`
    : value.status === 'CONFIRMED'
      ? `${value.amount} ${value.currency} returned to the customer's available balance.`
      : 'There were no eligible funds for this recovery request.';
  return <Alert severity={value.status === 'CONFIRMED' ? 'success' : 'info'} role="status">
    {text}
    <Typography variant="caption" component="p" sx={{ overflowWrap: 'anywhere' }}>
      Recovery ID {value.recoveryId}
    </Typography>
  </Alert>;
}

/** Uses authenticated Offer status to display and explicitly resume an inactive-offer recovery. */
export default function OfferRecoveryPanel({ offer }: { offer: Offer }) {
  const storageKey = `p2p-admin.offer-fund-recovery.${offer.offerId}`;
  const [saved, setSaved] = useState<SavedAttempt>(() => readAttempt(storageKey));
  const [confirmation, setConfirmation] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [lastResult, setLastResult] = useState<OfferFundRecovery | null>(null);
  const busyRef = useRef(false);
  const client = useQueryClient();
  const fundsKey = ['offer-recovery', offer.offerId, 'funds'];
  const walletKey = ['wallet-availability', offer.userId];
  const funds = useQuery({ queryKey: fundsKey, queryFn: () => getInactiveOfferFunds(offer), retry: false });
  const wallet = useQuery({
    queryKey: walletKey,
    queryFn: () => getAvailability(offer.userId),
    enabled: funds.isSuccess,
    retry: false,
    select: (availability) => {
      if (availability?.userId !== offer.userId || !Array.isArray(availability.wallets)) return null;
      const accounts = availability.wallets.filter((row) => row?.currency === offer.fromCurrency);
      const amount = accounts[0]?.availableBalance;
      return accounts.length === 1 && isNonnegativeDecimal(amount) ? amount : null;
    },
  });
  const original = saved.attempt;
  const operationId = original?.kind === 'operation' ? original.recoveryId : funds.data?.pendingRecoveryId ?? undefined;
  const operationKey = ['offer-recovery', offer.offerId, 'operation', operationId];
  const operation = useQuery({
    queryKey: operationKey,
    queryFn: () => getOfferRecovery(offer, operationId!),
    enabled: funds.isSuccess && operationId !== undefined,
    retry: false,
  });
  const current = operation.data ?? lastResult;
  const ready = funds.isSuccess && !funds.isFetching && !funds.data.requiresReview;
  const canStart = ready && !funds.data.pendingRecoveryId && !original
    && isPositiveDecimal(funds.data.recoverableAmount) && !saved.unavailable;
  const canResume = ready && !operation.isFetching && !operation.isError && operation.data?.status === 'PENDING'
    && original?.kind !== 'start' && !saved.unavailable;

  useEffect(() => {
    // A read can prove an identified recovery finished after a previous response was lost.
    const result = operation.data;
    if (busy || saved.unavailable || original?.kind !== 'operation' || !operation.isSuccess
        || !result || result.recoveryId !== original.recoveryId || result.status === 'PENDING') return;
    setLastResult(result);
    try {
      sessionStorage.removeItem(storageKey);
      setSaved({ attempt: null, unavailable: false });
    } catch {
      setSaved({ attempt: original, unavailable: true });
    }
  }, [busy, operation.data, operation.isSuccess, original, saved.unavailable, storageKey]);

  /** Save a start key or backend operation before calling Offer, preserving it across reload. */
  function save(attempt: Attempt | null, fallback: Attempt | null): boolean {
    try {
      if (attempt === null) sessionStorage.removeItem(storageKey);
      else sessionStorage.setItem(storageKey, JSON.stringify(attempt));
      setSaved({ attempt, unavailable: false });
      return true;
    } catch {
      setSaved({ attempt: fallback, unavailable: true });
      return false;
    }
  }

  /** Reconcile the latest authorized reads without issuing a write. */
  function refresh() {
    void funds.refetch();
    if (operationId !== undefined && funds.isSuccess) void operation.refetch();
    if (funds.isSuccess) void wallet.refetch();
  }

  /** Dispatch one explicit action under its original identity and keep uncertain results resumable. */
  async function send(attempt: Attempt, replay: boolean) {
    if (busyRef.current || saved.unavailable || !ready) return;
    busyRef.current = true;
    setBusy(true);
    setConfirmation(false);
    setMessage('');
    setLastResult(null);
    if (!save(attempt, original)) {
      setBusy(false);
      busyRef.current = false;
      return;
    }
    try {
      const result = attempt.kind === 'start'
        ? await startOfferRecovery(offer, attempt.key)
        : await resumeOfferRecovery(offer, attempt.recoveryId);
      setLastResult(result);
      client.setQueryData(['offer-recovery', offer.offerId, 'operation', result.recoveryId], result);
      save(result.status === 'PENDING' ? { kind: 'operation', recoveryId: result.recoveryId } : null, attempt);
    } catch (error) {
      if (attempt.kind === 'start' && error instanceof OfferApiError && error.status === 409
          && error.code === 'OFFER_RECOVERY_PENDING') {
        // Offer checks the original key first. This exact conflict identifies a different pending operation.
        save(null, attempt);
        setMessage('A recovery is already pending. Check its current status.');
      } else if (replay || uncertainOutcome(error)) {
        setMessage('The recovery result is unknown. Check its status or retry the original request.');
      } else {
        save(null, attempt);
        setMessage('Offer declined this recovery request. Check the current recovery details.');
      }
    } finally {
      void client.invalidateQueries({ queryKey: fundsKey });
      void client.invalidateQueries({ queryKey: walletKey });
      void client.invalidateQueries({ queryKey: ['offer-wallets', offer.userId] });
      void client.invalidateQueries({ queryKey: ['wallet-history', offer.userId] });
      setBusy(false);
      busyRef.current = false;
    }
  }

  /** Start a new logical operation only after explicit confirmation of current eligibility. */
  function confirmRecovery() {
    if (!canStart || busyRef.current) return;
    try { void send({ kind: 'start', key: crypto.randomUUID() }, false); }
    catch {
      setConfirmation(false);
      setMessage('The browser could not generate a recovery request ID.');
    }
  }

  const unavailable = funds.error instanceof OfferApiError && [401, 403, 404, 405, 501].includes(funds.error.status ?? 0);
  const detail = funds.data;

  return <Box component="section" aria-label="Fund recovery" sx={{ py: 1.5 }}>
    <Stack spacing={1.25}>
      <Typography component="h3" variant="subtitle2" fontWeight={700}>Fund recovery</Typography>
      {funds.isPending && <LoadingStatus label="Checking recovery eligibility…" />}
      {funds.isError && <Typography variant="body2" color="text.secondary" role="status">
        {unavailable ? 'Recovery details are unavailable through the current gateway.' : 'Unable to check recovery details.'}
      </Typography>}
      {funds.isSuccess && detail && <>
        {wallet.isSuccess && !wallet.isFetching && wallet.data !== null
          ? <FundsAmount label="Available wallet balance" amount={wallet.data} currency={detail.currency} />
          : <Typography variant="body2" color="text.secondary">
            {wallet.isFetching ? 'Checking available wallet balance…' : 'Available wallet balance is unavailable.'}
          </Typography>}
        <FundsAmount label="Eligible to recover" amount={detail.recoverableAmount} currency={detail.currency} />
        <FundsAmount label="Recovered to available balance" amount={detail.confirmedRecoveredAmount} currency={detail.currency} />
        <FundsAmount label="Claimed or protected" amount={detail.unavailableClaimedAmount} currency={detail.currency} />
        {detail.requiresReview && <Alert severity="warning">Offer requires review before funds can be recovered.</Alert>}
        {operationId && operation.isPending && <LoadingStatus label="Checking the existing recovery…" />}
        {operation.isError && <Alert severity="warning">Unable to verify the existing recovery. Check its status again.</Alert>}
        {current && <RecoveryResult value={current} />}
      </>}
      {saved.unavailable && <Alert severity="warning">This session could not save the recovery request. Check the recorded status before taking another action.</Alert>}
      {message && <Alert severity="warning">{message}</Alert>}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} useFlexGap sx={{ flexWrap: 'wrap' }}>
        {canStart && <Button variant="contained" onClick={() => setConfirmation(true)} disabled={busy}>Recover funds</Button>}
        {canResume && operation.data && <Button variant="outlined" disabled={busy}
          onClick={() => void send({ kind: 'operation', recoveryId: operation.data!.recoveryId }, true)}>Resume recovery</Button>}
        {original?.kind === 'start' && ready && !saved.unavailable && <Button variant="outlined" disabled={busy}
          onClick={() => void send(original, true)}>Retry original request</Button>}
        {(!unavailable || original) && <Button size="small" onClick={refresh} disabled={busy || funds.isFetching || operation.isFetching}>
          Check recovery status
        </Button>}
      </Stack>
      {busy && <LoadingStatus label="Requesting recovery…" />}
    </Stack>
    <Dialog open={confirmation} onClose={() => setConfirmation(false)} fullWidth maxWidth="xs"
      aria-labelledby="offer-recovery-confirm-title">
      <DialogTitle id="offer-recovery-confirm-title">Recover eligible funds?</DialogTitle>
      <DialogContent>
        {canStart && detail ? <Typography variant="body2">
          Offer currently reports {detail?.recoverableAmount} {offer.fromCurrency} eligible. The service will recover all funds
          that are eligible when it processes this request and return them to the customer's available balance.
        </Typography> : <Typography variant="body2">Check the current recovery details before confirming.</Typography>}
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setConfirmation(false)}>Back</Button>
        <Button variant="contained" disabled={busy || !canStart} onClick={confirmRecovery}>Confirm recovery</Button>
      </DialogActions>
    </Dialog>
  </Box>;
}
