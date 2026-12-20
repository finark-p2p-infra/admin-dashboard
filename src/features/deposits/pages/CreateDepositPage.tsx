import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Alert, Autocomplete, Box, Button, Card, CircularProgress, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { currencyMetadataQuery, getAvailability, listUsers } from '../../users-wallets/api/usersApi';
import { fullAmountLabel } from '../../../shared/fullAmount';
import { amountHint, matchAmountUnits } from '../../../shared/utils/matchAmount';
import type { UserRecord } from '../../users-wallets/types';
import { canRestartDepositCreation, createDeposit, previewDeposit, submitSavedDeposit, validDepositPrice,
  type CreateDepositAttempt, type CreatedDeposit } from '../api/createDepositApi';

const storageKey = 'p2p-admin.pending-deposit-create';

/** Restore a request saved before submission, preserving its idempotency key after reload. */
function readPending(): { attempt: CreateDepositAttempt | null; unavailable: boolean } {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return { attempt: null, unavailable: false };
    const value = JSON.parse(raw) as CreateDepositAttempt;
    if (!value || !/^[0-9a-f-]{36}$/i.test(value.userId) || !/^[0-9a-f-]{36}$/i.test(value.key)
      || typeof value.userLabel !== 'string' || typeof value.currency !== 'string' || !/^[A-Z]{3}$/.test(value.currency)
      || !validDepositPrice(value) || matchAmountUnits(value.amount, 4) === null) throw new Error('Invalid pending request');
    return { attempt: value, unavailable: false };
  } catch { return { attempt: null, unavailable: true }; }
}

/** Review and confirm a priced deposit, retaining the original amounts and key for uncertain requests. */
export default function CreateDepositPage() {
  const [user, setUser] = useState<UserRecord | null>(null);
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [currency, setCurrency] = useState('');
  const [amount, setAmount] = useState('');
  const [pendingState, setPendingState] = useState(readPending);
  const [review, setReview] = useState<CreateDepositAttempt | null>(null);
  const [result, setResult] = useState<CreatedDeposit | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const client = useQueryClient();
  useEffect(() => { const timer = window.setTimeout(() => setSearch(input.trim()), 300); return () => window.clearTimeout(timer); }, [input]);
  const users = useQuery({ queryKey: ['deposit-user-search', search], queryFn: () => listUsers(search, 'Active', 0), enabled: search.length >= 2 && !user, retry: false });
  const wallets = useQuery({ queryKey: ['deposit-wallets', user?.id], queryFn: () => getAvailability(user!.id), enabled: Boolean(user), retry: false });
  const metadata = useQuery({ ...currencyMetadataQuery, enabled: !pendingState.attempt });
  const supported = (wallets.data?.wallets ?? []).filter(w => w.status === 'ACTIVE' && metadata.data?.currencies.includes(w.currency));
  const scale = metadata.data?.minorUnits[currency];
  const unavailable = !metadata.data || metadata.isError || metadata.isFetching;

  /** Keep the original key through uncertainty. A confirmed price refusal requires a fresh preview and key. */
  async function send(attempt: CreateDepositAttempt) {
    if (busyRef.current) return;
    const hadEarlierAttempt = Boolean(pendingState.attempt);
    busyRef.current = true; setBusy(true); setError('');
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(attempt));
      setPendingState({ attempt, unavailable: false });
      setReview(null);
    } catch { setError('Unable to save recovery details. No deposit was sent.'); setBusy(false); busyRef.current = false; return; }
    try {
      const created = await (hadEarlierAttempt ? submitSavedDeposit(attempt) : createDeposit(attempt, metadata.data!.minorUnits));
      sessionStorage.removeItem(storageKey); setPendingState({ attempt: null, unavailable: false });
      setResult(created); void client.invalidateQueries({ queryKey: ['admin-deposits'] });
    } catch (err) {
      if (canRestartDepositCreation(err, hadEarlierAttempt)) {
        try { sessionStorage.removeItem(storageKey); setPendingState({ attempt: null, unavailable: false }); }
        catch { setError('Unable to clear the saved request. Restore session storage and retry.'); return; }
        setError(err.confirmedRefusal ? 'The deposit fee changed. Preview the new amounts before confirming.' : err.message);
      } else setError(`${err instanceof Error ? err.message : 'The request failed.'} Check the deposit status before retrying this request.`);
    }
    finally { setBusy(false); busyRef.current = false; }
  }

  /** Start a new priced review or send standalone instructions. A priced deposit requires a second, explicit confirmation. */
  async function submit(event: FormEvent) {
    event.preventDefault(); setError('');
    if (!user || unavailable || !supported.some(w => w.currency === currency) || wallets.isFetching || wallets.isError) {
      setError('Select a user and a supported active wallet.'); return;
    }
    if (matchAmountUnits(amount.trim(), scale) === null) { setError(amountHint(currency, scale)); return; }
    if (busyRef.current || pendingState.attempt || pendingState.unavailable) return;
    if (review) {
      if (review.userId === user.id && review.currency === currency && review.amount === amount.trim()) return send(review);
      setReview(null); setError('Review the selected wallet and amount again.'); return;
    }
    const draft = { userId: user.id, userLabel: `${user.name} · ${user.email}`, currency, amount: amount.trim() };
    // Standalone Deposit accepts instructions only. The development stack installs inclusive pricing.
    if (!fullAmountLabel) return send({ ...draft, key: crypto.randomUUID() });
    busyRef.current = true; setBusy(true); setResult(null);
    try { setReview(await previewDeposit(draft, metadata.data.minorUnits)); }
    catch (err) { setError(err instanceof Error ? err.message : 'Unable to verify the deposit fee.'); }
    finally { busyRef.current = false; setBusy(false); }
  }

  return <Box><Typography variant="h4" component="h1">Create test deposit</Typography>
    <Typography color="text.secondary" sx={{ mt: 1, mb: 3 }}>Create a pending deposit for a user’s wallet.</Typography>
    <Alert severity="info" sx={{ mb: 3 }}>This creates a test record. It does not connect to a bank or verify a payment. Approve it from the Deposits queue to credit the wallet.</Alert>
    {pendingState.unavailable && <Alert severity="error" sx={{ mb: 2 }}>Recovery storage is unavailable or invalid. Resolve the saved request before creating another deposit.</Alert>}
    {pendingState.attempt && <Alert severity="warning" sx={{ mb: 2, overflowWrap: 'anywhere' }}>
      {error || <>A previous request for {pendingState.attempt.userLabel} may have created a deposit.</>} {pendingState.attempt.amount} {pendingState.attempt.currency} <Button disabled={busy} onClick={() => void send(pendingState.attempt!)}>Retry same request</Button></Alert>}
    {error && !pendingState.attempt && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
    {result && <Alert severity="success" sx={{ mb: 2 }}>Deposit {result.depositReference} was created with status {result.status}. Deposit ID: {result.depositId}.
      {result.pricing && <> Gross {result.pricing.grossAmount} {result.currency} · Fee {result.pricing.feeAmount} {result.currency} · Net {result.pricing.netAmount} {result.currency}.</>}
      <Button component={Link} to={`/deposits?depositId=${encodeURIComponent(result.depositId)}`}>Review deposit</Button></Alert>}
    <Card variant="outlined" sx={{ p: 3, maxWidth: 760 }}><Box component="form" onSubmit={submit}><Stack spacing={2.5}>
      <Autocomplete options={input.trim() !== search ? [] : users.data?.content ?? []} value={user} inputValue={input} filterOptions={options => options}
        getOptionLabel={option => `${option.name} · ${option.email}`} isOptionEqualToValue={(a,b) => a.id === b.id}
        onInputChange={(_, value, reason) => { setInput(value); if (reason === 'input' && user) { setUser(null); setCurrency(''); } }}
        onChange={(_, value) => { setUser(value); setCurrency(''); }} loading={users.isFetching}
        disabled={busy || Boolean(review) || Boolean(pendingState.attempt) || pendingState.unavailable}
        renderInput={params => <TextField {...params} label="User" helperText={users.isError ? users.error.message : 'Search active users by name or email.'} error={users.isError} />} />
      {wallets.isError && <Alert severity="error" action={<Button onClick={() => void wallets.refetch()}>Retry</Button>}>{wallets.error.message}</Alert>}
      {metadata.isError && !pendingState.attempt && <Alert severity="error" action={<Button onClick={() => void metadata.refetch()}>Retry</Button>}>{metadata.error.message}</Alert>}
      {user && wallets.isSuccess && !unavailable && supported.length === 0 && <Alert severity="warning">This user needs an active wallet in a supported currency.</Alert>}
      <TextField select label="Wallet currency" value={currency} onChange={e => { setCurrency(e.target.value); setError(''); }} disabled={!user || unavailable || wallets.isFetching || wallets.isError || busy || Boolean(review) || Boolean(pendingState.attempt)}>
        {supported.map(w => <MenuItem key={w.currency} value={w.currency}>{w.currency}</MenuItem>)}
      </TextField>
      <TextField label="Amount" value={amount} onChange={e => { setAmount(e.target.value); setError(''); }} disabled={busy || Boolean(review) || Boolean(pendingState.attempt)}
        slotProps={{ htmlInput: { inputMode: 'decimal' } }} helperText={amountHint(currency, scale)} />
      {review?.confirmedPricing && <Alert severity="info" role="status">
        Gross deposit · {review.confirmedPricing.grossAmount} {currency} · Included fee · {review.confirmedPricing.feeAmount} {currency} · Net Wallet credit · {review.confirmedPricing.netAmount} {currency}
      </Alert>}
      <Button type="submit" variant="contained" disabled={busy || unavailable || !user || !currency || pendingState.unavailable || Boolean(pendingState.attempt)} startIcon={busy ? <CircularProgress size={18} /> : undefined}>{busy ? 'Checking…' : review ? 'Confirm deposit' : fullAmountLabel ? 'Preview deposit' : 'Create deposit'}</Button>
      {review && <Button disabled={busy} onClick={() => { setReview(null); setError(''); }}>Edit deposit</Button>}
    </Stack></Box></Card></Box>;
}
