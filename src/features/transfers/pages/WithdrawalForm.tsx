import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Autocomplete, Button, Card, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { currencyMetadataQuery, getAvailability, listUsers } from '../../users-wallets/api/usersApi';
import type { UserRecord } from '../../users-wallets/types';
import { amountHint, displayAmount, matchAmountUnits } from '../../../shared/utils/matchAmount';
import { canRestartPayout, previewPayout, submitPayout, validPayout, type Payout, type PayoutType } from '../api/withdrawalsApi';

const storageKey = 'p2p-admin.pending-withdrawal';

/** Fail closed if the exact original confirmation cannot be restored from this tab. */
function restore(): Payout | null | 'invalid' {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (raw === null) return null;
    const order = JSON.parse(raw);
    return validPayout(order) ? order : 'invalid';
  } catch { return 'invalid'; }
}

/**
 * Preview a simulated withdrawal or third-party send and confirm the exact debit, fee and payout. Resume an uncertain request with its saved key.
 * @param onCreated Opens the original transfer once Transfer confirms its identifier.
 */
export default function WithdrawalForm({ onCreated }: { onCreated: (id: string) => void }) {
  const [pending, setPending] = useState(restore);
  const [review, setReview] = useState<Payout | null>(null);
  const [user, setUser] = useState<UserRecord | null>(null);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [currency, setCurrency] = useState('');
  const [amount, setAmount] = useState('');
  const [transferType, setTransferType] = useState<PayoutType>('SELF_WITHDRAWAL');
  const [decline, setDecline] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Awaited<ReturnType<typeof submitPayout>>>();
  const [busy, setBusy] = useState(false);
  const active = useRef(false);
  const client = useQueryClient();
  useEffect(() => { const timer = setTimeout(() => setQuery(search.trim()), 300); return () => clearTimeout(timer); }, [search]);
  const users = useQuery({ queryKey: ['withdrawal-users', query], queryFn: () => listUsers(query, 'Active', 0),
    enabled: query.length >= 2 && !user && !pending, retry: false });
  const wallets = useQuery({ queryKey: ['withdrawal-wallets', user?.id], queryFn: () => getAvailability(user!.id),
    enabled: !!user && !pending, retry: false });
  const metadata = useQuery(currencyMetadataQuery);
  const choices = wallets.data?.wallets.filter(w => w.userId === user?.id && w.walletId && w.status === 'ACTIVE'
    && ['CAD', 'NGN'].includes(w.currency) && metadata.data?.currencies.includes(w.currency)) ?? [];
  const wallet = choices.find(w => w.currency === currency);
  const scale = metadata.data?.minorUnits[currency];
  const eligible = !!wallet && !wallets.isFetching && !wallets.isError && !metadata.isError && !metadata.isFetching
    && matchAmountUnits(amount.trim(), scale) !== null;
  const order = pending === 'invalid' ? null : pending ?? review;
  const sending = (order ? order.pricing.transferType : transferType) === 'THIRD_PARTY_TRANSFER';
  const operation = sending ? 'transfer' : 'withdrawal';

  /** Keep uncertain payouts locked to the saved instruction. A confirmed refusal clears the review and its key. */
  async function request() {
    if (active.current || pending === 'invalid') return;
    active.current = true; setBusy(true); setError(''); setResult(undefined);
    try {
      if (!order) {
        if (eligible && user && wallet?.walletId) setReview(await previewPayout({
          userId: user.id, walletId: wallet.walletId, amount: amount.trim(), currency, decline, transferType,
        }, scale));
        return;
      }
      try { sessionStorage.setItem(storageKey, JSON.stringify(order)); }
      catch { setError('Unable to save recovery details. No new request was sent.'); return; }
      setPending(order);
      const receipt = await submitPayout(order);
      sessionStorage.removeItem(storageKey);
      setResult(receipt); setPending(null); setReview(null); setAmount(''); setDecline(false);
      void client.invalidateQueries({ queryKey: ['withdrawal-wallets'] });
      onCreated(receipt.id);
    } catch (err) {
      if (order && canRestartPayout(err, Boolean(pending))) {
        try { sessionStorage.removeItem(storageKey); setPending(null); setReview(null); }
        catch { setError('Unable to clear the saved request. Restore session storage and retry.'); return; }
        setError(err.confirmedRefusal ? 'Payout amounts have changed. Preview again. Reference ' + err.correlationId : err.message);
      } else setError(err instanceof Error ? err.message : 'Unable to verify the payout.');
    } finally { active.current = false; setBusy(false); }
  }

  return <Card variant="outlined" sx={{ p: 2.5, mb: 2.5 }}><Stack spacing={1.5}>
    <Typography variant="h6" component="h2">Test transfer or withdrawal</Typography>
    {pending === 'invalid' && <Alert severity="error">Resolve the invalid or unavailable saved request before creating another.</Alert>}
    {error && <Alert severity="error">{error}</Alert>}
    {result && <Alert severity={result.status === 'FAILED' ? 'warning' : 'info'}>Payout {result.reference} · {result.status}. Review the operation details below.</Alert>}
    {!pending && !review && <>
      <TextField select label="Payout type" value={transferType} disabled={busy}
        onChange={event => { setTransferType(event.target.value as PayoutType); setError(''); }}
        helperText={sending ? 'The recipient is a simulated third party.' : 'The recipient is the selected customer.'}>
        <MenuItem value="SELF_WITHDRAWAL">Self-withdrawal</MenuItem>
        <MenuItem value="THIRD_PARTY_TRANSFER">Third-party transfer</MenuItem>
      </TextField>
      <Stack direction={{ xs: 'column', lg: 'row' }} gap={1.5}>
        <Autocomplete fullWidth disabled={busy} options={query === search.trim() ? users.data?.content ?? [] : []}
          value={user} inputValue={search} filterOptions={options => options} loading={users.isFetching}
          getOptionLabel={option => option.name + ' · ' + option.email} isOptionEqualToValue={(a, b) => a.id === b.id}
          onInputChange={(_, value, reason) => { setSearch(value); if (reason === 'input' && user) { setUser(null); setCurrency(''); } }}
          onChange={(_, value) => { setUser(value); setCurrency(''); }}
          renderInput={params => <TextField {...params} label={sending ? 'Sender' : 'Withdrawal customer'} error={users.isError}
            helperText={users.error?.message ?? 'Search active test users by name or email.'} />} />
        <TextField select fullWidth label="Source wallet" disabled={busy || !choices.length || wallets.isFetching}
          value={wallet ? currency : ''} onChange={e => setCurrency(e.target.value)}>
          {choices.map(w => <MenuItem key={w.walletId} value={w.currency}>{w.currency} · {displayAmount(w.availableBalance, metadata.data?.minorUnits[w.currency])} available</MenuItem>)}
        </TextField>
        <TextField fullWidth disabled={busy} label={sending ? 'Gross transfer' : 'Gross withdrawal'} value={amount} onChange={e => setAmount(e.target.value)}
          slotProps={{ htmlInput: { inputMode: 'decimal' } }} helperText={amountHint(currency, scale)} />
      </Stack>
      {user && wallets.isSuccess && metadata.isSuccess && !choices.length && <Alert severity="warning">This customer needs an active CAD or NGN wallet.</Alert>}
      {(wallets.error || metadata.error) && <Alert severity="error" action={<Button onClick={() => void (wallets.error ? wallets : metadata).refetch()}>Retry</Button>}>
        {wallets.error?.message ?? metadata.error?.message}</Alert>}
      <FormControlLabel label="Simulate payout decline" control={<Checkbox disabled={busy} checked={decline} onChange={e => setDecline(e.target.checked)} />} />
    </>}
    {order && <Alert severity={pending ? 'warning' : 'info'} sx={{ overflowWrap: 'anywhere' }}>
      {pending && !busy && 'Check operations for the result. Resuming uses the saved request and cannot send a second payout. '}
      <Typography variant="body2">{sending ? 'Third-party transfer' : 'Self-withdrawal'} · Customer {order.userId}</Typography>
      <Typography variant="body2">{order.decline ? 'Simulated decline' : sending ? 'Simulated payout to Test Recipient' : 'Simulated payout'}</Typography>
      <Typography variant="body2" fontWeight={650}>
        Debit {order.pricing.grossAmount} {order.currency} · Included fee {order.pricing.feeAmount} {order.currency} · Payout {order.pricing.payoutAmount} {order.currency}
      </Typography>
    </Alert>}
    {pending !== 'invalid' && <Stack direction="row" gap={1}>
      <Button variant="contained" disabled={busy || (!order && !eligible)} onClick={() => void request()}>
        {busy ? 'Checking…' : pending ? 'Resume ' + operation + ' request' : review ? 'Confirm ' + operation : 'Preview ' + operation}
      </Button>
      {review && !pending && <Button disabled={busy} onClick={() => { setReview(null); setError(''); }}>Edit</Button>}
    </Stack>}
  </Stack></Card>;
}
