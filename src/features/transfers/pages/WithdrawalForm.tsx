import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Autocomplete, Button, Card, Checkbox, FormControlLabel, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { currencyMetadataQuery, getAvailability, listUsers } from '../../users-wallets/api/usersApi';
import type { UserRecord } from '../../users-wallets/types';
import { amountHint, displayAmount, matchAmountUnits } from '../../../shared/utils/matchAmount';
import { DashboardApiError } from '../../../shared/http/apiErrors';
import { previewWithdrawal, submitWithdrawal, validWithdrawal, type Withdrawal } from '../api/withdrawalsApi';

const storageKey = 'p2p-admin.pending-withdrawal';

/** Fail closed if the exact original confirmation cannot be restored from this tab. */
function restore(): Withdrawal | null | 'invalid' {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (raw === null) return null;
    const order = JSON.parse(raw);
    return validWithdrawal(order) ? order : 'invalid';
  } catch { return 'invalid'; }
}

/** Confirm a synthetic withdrawal separately from preview, retaining the key across uncertain responses. */
export default function WithdrawalForm({ onCreated }: { onCreated: (id: string) => void }) {
  const [pending, setPending] = useState(restore);
  const [review, setReview] = useState<Withdrawal | null>(null);
  const [user, setUser] = useState<UserRecord | null>(null);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [currency, setCurrency] = useState('');
  const [amount, setAmount] = useState('');
  const [decline, setDecline] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<Awaited<ReturnType<typeof submitWithdrawal>>>();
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

  /** Keep the form locked while the displayed amounts or the submitted receipt are being verified. */
  async function request() {
    if (active.current || pending === 'invalid') return;
    active.current = true; setBusy(true); setError(''); setResult(undefined);
    try {
      if (!order) {
        if (eligible && user && wallet?.walletId) setReview(await previewWithdrawal({
          userId: user.id, walletId: wallet.walletId, amount: amount.trim(), currency, decline,
        }, scale));
        return;
      }
      try { sessionStorage.setItem(storageKey, JSON.stringify(order)); }
      catch { setError('Unable to save recovery details. No new request was sent.'); return; }
      setPending(order);
      const receipt = await submitWithdrawal(order);
      sessionStorage.removeItem(storageKey);
      setResult(receipt); setPending(null); setReview(null); setAmount(''); setDecline(false);
      void client.invalidateQueries({ queryKey: ['withdrawal-wallets'] });
      onCreated(receipt.id);
    } catch (err) {
      if (!pending && order && err instanceof DashboardApiError && !err.ambiguous
        && ([400, 401, 403, 422].includes(err.status ?? 0) || err.confirmedRefusal)) {
        try { sessionStorage.removeItem(storageKey); setPending(null); setReview(null); }
        catch { /* Preserve the exact attempt if storage cannot be updated. */ }
      }
      setError(err instanceof DashboardApiError && err.confirmedRefusal
        ? 'Withdrawal amounts have changed. Preview again. Reference ' + err.correlationId
        : err instanceof Error ? err.message : 'Unable to verify the withdrawal.');
    } finally { active.current = false; setBusy(false); }
  }

  return <Card variant="outlined" sx={{ p: 2.5, mb: 2.5 }}><Stack spacing={1.5}>
    <Typography variant="h6" component="h2">Test withdrawal</Typography>
    {pending === 'invalid' && <Alert severity="error">Resolve the invalid or unavailable saved withdrawal before creating another.</Alert>}
    {error && <Alert severity="error">{error}</Alert>}
    {result && <Alert severity={result.status === 'FAILED' ? 'warning' : 'info'}>Withdrawal {result.reference} · {result.status}. Review the operation details below.</Alert>}
    {!pending && !review && <>
      <Stack direction={{ xs: 'column', lg: 'row' }} gap={1.5}>
        <Autocomplete fullWidth disabled={busy} options={query === search.trim() ? users.data?.content ?? [] : []}
          value={user} inputValue={search} filterOptions={options => options} loading={users.isFetching}
          getOptionLabel={option => option.name + ' · ' + option.email} isOptionEqualToValue={(a, b) => a.id === b.id}
          onInputChange={(_, value, reason) => { setSearch(value); if (reason === 'input' && user) { setUser(null); setCurrency(''); } }}
          onChange={(_, value) => { setUser(value); setCurrency(''); }}
          renderInput={params => <TextField {...params} label="Withdrawal customer" error={users.isError}
            helperText={users.error?.message ?? 'Search active test users by name or email.'} />} />
        <TextField select fullWidth label="Source wallet" disabled={busy || !choices.length || wallets.isFetching}
          value={wallet ? currency : ''} onChange={e => setCurrency(e.target.value)}>
          {choices.map(w => <MenuItem key={w.walletId} value={w.currency}>{w.currency} · {displayAmount(w.availableBalance, metadata.data?.minorUnits[w.currency])} available</MenuItem>)}
        </TextField>
        <TextField fullWidth disabled={busy} label="Gross withdrawal" value={amount} onChange={e => setAmount(e.target.value)}
          slotProps={{ htmlInput: { inputMode: 'decimal' } }} helperText={amountHint(currency, scale)} />
      </Stack>
      {user && wallets.isSuccess && metadata.isSuccess && !choices.length && <Alert severity="warning">This customer needs an active CAD or NGN wallet.</Alert>}
      {(wallets.error || metadata.error) && <Alert severity="error" action={<Button onClick={() => void (wallets.error ? wallets : metadata).refetch()}>Retry</Button>}>
        {wallets.error?.message ?? metadata.error?.message}</Alert>}
      <FormControlLabel label="Simulate payout decline" control={<Checkbox disabled={busy} checked={decline} onChange={e => setDecline(e.target.checked)} />} />
    </>}
    {order && <Alert severity={pending ? 'warning' : 'info'} sx={{ overflowWrap: 'anywhere' }}>
      {pending && !busy && 'The outcome may be unknown. Check operations before retrying the same request. '}
      Customer {order.userId} · {order.decline ? 'Simulated decline' : 'Simulated payout'} · Debit {order.pricing.grossAmount} {order.currency} · Included fee {order.pricing.feeAmount} {order.currency} · Payout {order.pricing.payoutAmount} {order.currency}
    </Alert>}
    {pending !== 'invalid' && <Stack direction="row" gap={1}>
      <Button variant="contained" disabled={busy || (!order && !eligible)} onClick={() => void request()}>
        {busy ? 'Checking…' : pending ? 'Retry same request' : review ? 'Confirm withdrawal' : 'Preview withdrawal'}
      </Button>
      {review && !pending && <Button disabled={busy} onClick={() => { setReview(null); setError(''); }}>Edit</Button>}
    </Stack>}
  </Stack></Card>;
}
