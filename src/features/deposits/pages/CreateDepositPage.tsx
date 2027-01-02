import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Alert, Autocomplete, Box, Button, Card, CircularProgress, Divider, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { ArrowBackRounded, ScienceOutlined, AccountBalanceOutlined } from '@mui/icons-material';
import { getCurrencyMetadata, getAvailability, getUser, listUsers, profileGrants, walletGrants } from '../../users-wallets/api/usersApi';
import { fullAmountLabel, rehearsal } from '../../../shared/fullAmount';
import { useAdminRead } from '../../../shared/http/AdminReadAccess';
import { DashboardApiError } from '../../../shared/http/apiErrors';
import { amountHint, displayAmount, matchAmountUnits } from '../../../shared/utils/matchAmount';
import type { UserRecord } from '../../users-wallets/types';
import type { AdminSession } from '../../session/sessionApi';
import { depositGrants, eligibilityRefused, priceChanged, type PaymentSource } from '../api/depositsApi';
import { canRestartDepositCreation, createDeposit, depositCurrencies, previewDeposit, simulatedDeposits, submitSavedDeposit,
  validDepositPrice, validSavedDeposit, type CreateDepositAttempt, type CreatedDeposit } from '../api/createDepositApi';
import CreatedDepositReceipt from '../components/CreatedDepositReceipt';

type Pending = { attempt: CreateDepositAttempt | null; unavailable: boolean };
const empty: Pending = { attempt: null, unavailable: false };

/** A corrupt or inaccessible saved command blocks replacement until the original outcome can be reconciled. */
function readPending(storageKey: string): Pending {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (raw === null) return empty;
    const value = JSON.parse(raw) as CreateDepositAttempt;
    const valid = rehearsal ? value && /^[0-9a-f-]{36}$/i.test(value.userId) && /^[0-9a-f-]{36}$/i.test(value.key)
      && typeof value.userLabel === 'string' && /^[A-Z]{3}$/.test(value.currency)
      && validDepositPrice(value) && matchAmountUnits(value.amount, 4) !== null : validSavedDeposit(value);
    if (valid) return { attempt: value, unavailable: false };
  } catch { /* Fail closed when storage cannot establish whether a deposit is pending. */ }
  return { attempt: null, unavailable: true };
}

/** Review exact funding terms. An interrupted submission survives navigation under its original administrator. */
export default function CreateDepositPage({ session, recheck }: { session?: AdminSession; recheck?: () => void }) {
  const storageKey = 'p2p-admin.pending-deposit-create' + (session ? '.' + session.account.id : '');
  const [pending, setPending] = useState(() => readPending(storageKey));
  const [user, setUser] = useState<UserRecord | null>(null);
  const [input, setInput] = useState('');
  const [search, setSearch] = useState('');
  const [currency, setCurrency] = useState('');
  const [amount, setAmount] = useState('');
  const [source, setSource] = useState<PaymentSource>('MANUAL');
  const [reference, setReference] = useState('');
  const [review, setReview] = useState<CreateDepositAttempt | null>(null);
  const [result, setResult] = useState<CreatedDeposit | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const client = useQueryClient();
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(input.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [input]);

  const editing = !pending.attempt && !pending.unavailable && !result;
  const users = useAdminRead(profileGrants.read, ['deposit-user-search', search],
    signal => listUsers(search, 'Active', 0, signal), editing && !user && search.length >= 2 && input.trim() === search);
  const profile = useAdminRead(profileGrants.read, ['user', user?.id], signal => getUser(user!.id, signal), editing && Boolean(user));
  const customer = profile.isSuccess && !profile.isFetching && profile.data.status === 'Active' ? profile.data : null;
  const wallets = useAdminRead(walletGrants.balances, ['wallet-availability', user?.id],
    signal => getAvailability(user!.id, signal), editing && Boolean(customer));
  const metadata = useAdminRead(walletGrants.balances, ['wallet-currencies'], getCurrencyMetadata, editing);
  const supported = (wallets.data?.wallets ?? []).filter(w => w.status === 'ACTIVE'
    && depositCurrencies.includes(w.currency) && metadata.data?.currencies.includes(w.currency));
  const scale = metadata.data?.minorUnits[currency];
  const ready = Boolean(customer && wallets.isSuccess && !wallets.isFetching && metadata.isSuccess && !metadata.isFetching);
  const eligible = ready && supported.some(w => w.currency === currency);
  const locked = busy || Boolean(review);
  const terms = pending.attempt ?? review;
  const provider = (terms?.paymentSource ?? source) === 'PROVIDER';

  /** Refresh only authorized views whose balances, timeline or records may have changed. */
  function refresh(attempt: CreateDepositAttempt, receipt?: CreatedDeposit) {
    const id = receipt?.depositId;
    /** An uncertain response has no ID, so invalidate the matching query family. */
    function invalidate(permission: string, key: string, resource?: string) {
      if (rehearsal || session?.permissions.includes(permission)) {
        void client.invalidateQueries({ queryKey: resource ? [key, resource] : [key] });
      }
    }
    invalidate(depositGrants.records, 'admin-deposits');
    invalidate(depositGrants.records, 'admin-deposit', id);
    if (attempt.paymentSource === 'PROVIDER') {
      invalidate(depositGrants.history, 'deposit-payment-history', id);
      invalidate(walletGrants.balances, 'wallet-availability', attempt.userId);
      invalidate(walletGrants.ledger, 'wallet-history', attempt.userId);
      invalidate('wallet.revenue.read', 'wallet-revenue');
    }
  }

  /** Persist before sending once. Late replies cannot clear a different session's pending instruction. */
  async function send(attempt: CreateDepositAttempt) {
    if (active.current || pending.unavailable || (!pending.attempt && !eligible)) return;
    const retry = Boolean(pending.attempt);
    const saved = JSON.stringify(attempt);
    const controller = active.current = new AbortController();
    setBusy(true); setError('');
    try {
      try {
        const existing = sessionStorage.getItem(storageKey);
        if (retry ? existing !== saved : existing !== null) throw new Error();
        sessionStorage.setItem(storageKey, saved);
      } catch { setError('Unable to verify recovery storage. No request was sent. Reload this page before continuing.'); return; }
      setPending({ attempt, unavailable: false });
      setReview(null);
      try {
        const created = retry ? await submitSavedDeposit(attempt, session)
          : await createDeposit(attempt, metadata.data!.minorUnits, session);
        if (controller.signal.aborted) return;
        sessionStorage.removeItem(storageKey);
        setPending(empty); setResult(created);
        refresh(attempt, created);
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof DashboardApiError && (err.status === 401 || err.status === 403 || err.code === 'SESSION_UNAVAILABLE')) recheck?.();
        if (canRestartDepositCreation(err, retry)) {
          try { sessionStorage.removeItem(storageKey); setPending(empty); }
          catch { setError('Restore session storage to resolve this instruction.'); return; }
          if (err.guidance === eligibilityRefused) { setUser(null); setCurrency(''); setInput(''); }
          setError(err.confirmedRefusal && err.guidance === priceChanged
            ? 'The deposit fee changed. Review the new amounts before confirming.' : err.message);
        } else {
          refresh(attempt);
          setError('The deposit outcome is uncertain. Check the records or retry the same instruction.'
            + (err instanceof DashboardApiError && err.correlationId ? ' Reference ' + err.correlationId : ''));
        }
      }
    } finally { active.current = null; setBusy(false); }
  }

  /** Freeze the selected customer, source and exact amounts until explicit confirmation or edit. */
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (active.current || !editing || !customer || !eligible || !metadata.data || review) return;
    if (matchAmountUnits(amount.trim(), scale) === null) { setError(amountHint(currency, scale)); return; }
    const draft = { userId: customer.id, currency, amount: amount.trim(), paymentSource: source,
      ...(rehearsal && { userLabel: customer.name }),
      ...(!rehearsal && source === 'MANUAL' && reference.trim() && { externalBankReference: reference.trim() }) };
    if (rehearsal && !fullAmountLabel) return send({ ...draft, key: crypto.randomUUID() });
    const controller = active.current = new AbortController();
    setBusy(true); setError('');
    try {
      const quote = await previewDeposit(draft, metadata.data.minorUnits, session, controller.signal);
      if (!controller.signal.aborted) setReview(quote);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof DashboardApiError && (err.status === 401 || err.status === 403 || err.code === 'SESSION_UNAVAILABLE')) recheck?.();
      setError(err instanceof Error ? err.message : 'Unable to verify the deposit fee.');
    } finally { active.current = null; setBusy(false); }
  }

  /** Clear every prior selection before offering a second, independently priced deposit. */
  function reset() {
    setResult(null); setUser(null); setCurrency(''); setInput(''); setAmount(''); setReference(''); setSource('MANUAL');
  }

  return <Stack spacing={2.5}>
    <Box>
      {(rehearsal || session?.permissions.includes(depositGrants.records)) &&
        <Button size="small" component={Link} to="/deposits" startIcon={<ArrowBackRounded />} sx={{ mb: 1 }}>Deposits</Button>}
      <Typography variant="h4" component="h1" fontWeight={750}>{rehearsal ? 'Create test deposit' : 'Create deposit'}</Typography>
      {!result && <Typography color="text.secondary" sx={{ mt: 0.75 }}>Fund an existing customer wallet. Review the fee before confirming.</Typography>}
    </Box>
    {pending.unavailable && <Alert severity="error">Recovery storage is unavailable or invalid. Resolve the saved request before creating another deposit.</Alert>}
    {error && !pending.attempt && <Alert severity="error">{error}</Alert>}
    {result && <CreatedDepositReceipt receipt={result} reset={reset} />}
    {!pending.unavailable && !result && <Box sx={{ display: 'grid', gap: 2.5, alignItems: 'start',
      gridTemplateColumns: { xs: '1fr', lg: pending.attempt ? 'minmax(0, 620px)' : 'minmax(0, 1.4fr) minmax(320px, 1fr)' } }}>
      {!pending.attempt && <Card variant="outlined" sx={{ p: { xs: 2, sm: 3 }, minWidth: 0 }}>
        <Stack component="form" id="deposit-form" onSubmit={submit} spacing={2.5}>
          <Typography component="h2" variant="h6">Deposit details</Typography>
          <Autocomplete options={input.trim() === search ? users.data?.content.filter(item => item.status === 'Active') ?? [] : []}
            value={user} inputValue={input} filterOptions={options => options} disabled={locked} loading={users.isFetching}
            noOptionsText={input.trim().length < 2 ? 'Enter at least two characters' : 'No active customers found'}
            getOptionLabel={option => option.name + ' · ' + option.email} isOptionEqualToValue={(a,b) => a.id === b.id}
            onInputChange={(_, value, reason) => {
              setInput(value);
              if (reason === 'input' && user) { setUser(null); setCurrency(''); setReference(''); }
            }}
            onChange={(_, value) => { setUser(value); setCurrency(''); setAmount(''); setReference(''); setError(''); }}
            renderInput={params => <TextField {...params} label="Customer" error={users.isError}
              helperText={users.isError ? users.error.message : 'Search active customers by name or email.'} />} />
          {user && profile.isSuccess && profile.data.status !== 'Active' && <Alert severity="warning">Select an active customer.</Alert>}
          {[profile, wallets, metadata].map((query, i) => query.isError && <Alert key={i} severity="error"
            action={<Button onClick={() => void query.refetch()}>Retry</Button>}>{query.error.message}</Alert>)}
          {ready && !supported.length && <Alert severity="warning">This customer needs an active wallet in a supported currency.</Alert>}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField fullWidth select label="Wallet currency" value={currency} disabled={!ready || locked || !supported.length}
              onChange={e => { setCurrency(e.target.value); setAmount(''); setError(''); }}>
              {supported.map(w => <MenuItem key={w.currency} value={w.currency}>{w.currency}</MenuItem>)}
            </TextField>
            <TextField fullWidth label="Amount" value={amount} onChange={e => { setAmount(e.target.value); setError(''); }}
              disabled={!eligible || locked} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
          </Stack>
          <TextField select label="Payment source" value={source} disabled={locked || !simulatedDeposits}
            onChange={event => { setSource(event.target.value as PaymentSource); setReference(''); setError(''); }}>
            <MenuItem value="MANUAL">Manual</MenuItem>
            {simulatedDeposits && <MenuItem value="PROVIDER">Simulated pay-in</MenuItem>}
          </TextField>
          {!provider && !rehearsal && <TextField label="Bank reference (optional)" value={reference} disabled={locked}
            slotProps={{ htmlInput: { maxLength: 120 } }} onChange={event => setReference(event.target.value)} />}
        </Stack>
      </Card>}
      <Card variant="outlined" sx={{ p: { xs: 2, sm: 3 }, minWidth: 0, overflowWrap: 'anywhere' }}>
        <Stack spacing={2}>
          <Stack direction="row" alignItems="center" gap={1}>
            {provider ? <ScienceOutlined color="primary" /> : <AccountBalanceOutlined color="primary" />}
            <Typography component="h2" variant="h6">{pending.attempt ? 'Saved deposit' : 'Deposit summary'}</Typography>
          </Stack>
          {pending.attempt && !busy && <Alert severity="warning">{error || 'An earlier submission may have succeeded. Check the records or retry the same instruction.'}</Alert>}
          <Box>
            <Typography fontWeight={600}>{pending.attempt ? pending.attempt.userId : customer?.name ?? 'Select a customer'}</Typography>
            <Typography variant="body2" color="text.secondary">{customer && !pending.attempt && customer.email + ' · '}
              {provider ? 'Simulated pay-in' : 'Manual'}</Typography>
            {terms?.externalBankReference && <Typography variant="body2">Bank reference · {terms.externalBankReference}</Typography>}
          </Box>
          <Divider />
          <Stack spacing={1.5} aria-live="polite">
            {[['Gross amount', terms?.amount ?? (eligible && matchAmountUnits(amount.trim(), scale) !== null ? amount.trim() : '')],
              ['Included fee', terms?.confirmedPricing?.feeAmount], ['Net wallet credit', terms?.confirmedPricing?.netAmount]].map(([label, value], i) =>
              <Stack direction="row" key={label} gap={1} justifyContent="space-between">
                <Typography color="text.secondary">{label}</Typography>
                <Typography align="right" fontWeight={i === 2 ? 750 : 550} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                  {value ? displayAmount(value, scale) + ' ' + (terms?.currency ?? currency) : '—'}
                </Typography>
              </Stack>)}
          </Stack>
          <Alert severity={provider ? 'warning' : 'info'}>{provider
            ? 'A successful simulated payment credits the wallet automatically. No real payment is collected.'
            : 'A manual deposit stays pending until reviewed. Creating it does not credit the wallet.'}</Alert>
          {terms ? <>
            <Button variant="contained" disabled={busy || (!pending.attempt && !eligible)} onClick={() => void send(terms)}>
              {busy ? 'Submitting…' : pending.attempt ? 'Retry same request' : 'Confirm deposit'}
            </Button>
            {!pending.attempt && <Button disabled={busy} onClick={() => { setReview(null); setError(''); }}>Edit deposit</Button>}
          </> : <Button variant="contained" type="submit" form="deposit-form" disabled={!eligible || !amount.trim() || busy}
              startIcon={busy ? <CircularProgress size={18} /> : undefined}>{busy ? 'Checking…' : 'Preview deposit'}</Button>}
        </Stack>
      </Card>
    </Box>}
  </Stack>;
}
