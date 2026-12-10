import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import {
  Alert, Autocomplete, Box, Button, Card, Checkbox, Chip, CircularProgress, Dialog, DialogActions,
  DialogContent, DialogTitle, Divider, FormControlLabel, InputAdornment, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import DateTimeField from '../../../shared/components/DateTimeField';
import { getAvailability, getCurrencies, listUsers } from '../../users-wallets/api/usersApi';
import type { UserRecord } from '../../users-wallets/types';
import { createOffer, OfferApiError, uncertainOutcome, type CreateOfferPayload } from '../api/offersApi';

interface OfferForm {
  user: UserRecord | null;
  fromCurrency: string;
  toCurrency: string;
  amount: string;
  receiveAmount: string;
  minimum: string;
  maximum: string;
  autoExpire: boolean;
  expiresAt: string;
}
interface PendingOffer { userId: string; userLabel: string; key: string; payload: CreateOfferPayload; uncertain: boolean }
type FieldErrors = Partial<Record<'user' | 'fromCurrency' | 'toCurrency' | 'amount' | 'receiveAmount' | 'minimum' | 'maximum' | 'expiresAt', string>>;
const PENDING_KEY = 'p2p-admin.pending-offer-creation';
const emptyValues: OfferForm = { user: null, fromCurrency: '', toCurrency: '', amount: '', receiveAmount: '', minimum: '', maximum: '', autoExpire: false, expiresAt: '' };

/** Accept the original dated or open-ended terms without changing the body used for a replay. */
function validSavedExpiry({ expiresAt, autoExpire }: CreateOfferPayload): boolean {
  if (autoExpire === false) return expiresAt == null;
  return (autoExpire === undefined || autoExpire === true)
    && typeof expiresAt === 'string' && Number.isFinite(Date.parse(expiresAt));
}

/** Restore the exact unfinished request so a retry cannot reserve funds with a new key. */
function readPendingOffer(): { pending: PendingOffer | null; unavailable: boolean } {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    if (!raw) return { pending: null, unavailable: false };
    const saved = JSON.parse(raw) as PendingOffer;
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!saved || typeof saved.userId !== 'string' || !uuid.test(saved.userId) || typeof saved.userLabel !== 'string' || typeof saved.key !== 'string' || !uuid.test(saved.key) || typeof saved.uncertain !== 'boolean' || !saved.payload ||
      typeof saved.payload.fromCurrency !== 'string' || !/^[A-Z]{3}$/.test(saved.payload.fromCurrency) || typeof saved.payload.toCurrency !== 'string' || !/^[A-Z]{3}$/.test(saved.payload.toCurrency) ||
      typeof saved.payload.amount !== 'string' || typeof saved.payload.expectedReceiveAmount !== 'string' ||
      !validSavedExpiry(saved.payload) ||
      !(saved.payload.minMatchAmount === null || typeof saved.payload.minMatchAmount === 'string') ||
      !(saved.payload.maxMatchAmount === null || typeof saved.payload.maxMatchAmount === 'string')) throw new Error('Invalid saved request');
    // A reload may interrupt a request after it was sent, regardless of its previous flag.
    return { pending: { ...saved, uncertain: true }, unavailable: false };
  } catch { return { pending: null, unavailable: true }; }
}

/** Convert a positive four-place amount to exact integer units, rejecting database overflow. */
function units(value: string): bigint | null {
  const match = /^(\d{1,15})(?:\.(\d{1,4}))?$/.exec(value);
  if (!match) return null;
  const result = BigInt(match[1]) * 10000n + BigInt((match[2] || '').padEnd(4, '0'));
  return result > 0n ? result : null;
}

/** Validate the V2 offer fields without converting monetary values to floating point. */
function validate(values: OfferForm): FieldErrors {
  const errors: FieldErrors = {};
  const amount = units(values.amount);
  if (!values.user) errors.user = 'Select a user.';
  if (!values.fromCurrency) errors.fromCurrency = 'Select a wallet currency.';
  if (!values.toCurrency || values.fromCurrency === values.toCurrency) errors.toCurrency = 'Choose a different receiving currency.';
  if (amount === null) errors.amount = 'Enter a positive amount with up to 15 whole digits and four decimal places.';
  if (units(values.receiveAmount) === null) errors.receiveAmount = 'Enter a positive amount with up to 15 whole digits and four decimal places.';
  const receive = units(values.receiveAmount);
  if (amount !== null && receive !== null) {
    const rate = (receive * 100000000n * 2n + amount) / (amount * 2n);
    // A rounded zero or an overflow cannot be stored as a usable NUMERIC(19,8) rate.
    if (rate === 0n || rate >= 10000000000000000000n) errors.receiveAmount = 'These amounts produce a rate outside the supported range.';
  }
  for (const field of ['minimum', 'maximum'] as const) {
    if (!values[field]) continue;
    const bound = units(values[field]);
    if (bound === null || bound < 100n) errors[field] = 'Enter at least 0.01 with up to four decimal places.';
    else if (amount !== null && bound > amount) errors[field] = 'Cannot exceed the amount sent.';
  }
  if (values.minimum && values.maximum && !errors.minimum && !errors.maximum && units(values.minimum)! > units(values.maximum)!) errors.maximum = 'Must be at least the minimum match amount.';
  if (values.autoExpire) {
    const expiry = Date.parse(values.expiresAt);
    if (!Number.isFinite(expiry) || expiry <= Date.now()) errors.expiresAt = 'Choose a future date and time.';
  }
  return errors;
}

/** Show the service's eight-place HALF_UP rate calculation using exact integer arithmetic. */
function indicativeRate(send: string, receive: string): string {
  const a = units(send); const b = units(receive);
  if (!a || !b) return '—';
  const scaled = (b * 100000000n * 2n + a) / (a * 2n);
  return `${scaled / 100000000n}.${String(scaled % 100000000n).padStart(8, '0')}`;
}

/** Create an offer for a selected user and retain the exact request across uncertain outcomes. */
export default function CreateOfferPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [values, setValues] = useState<OfferForm>(emptyValues);
  const [userInput, setUserInput] = useState('');
  const [search, setSearch] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [reviewOpen, setReviewOpen] = useState(false);
  const [recovery, setRecovery] = useState(readPendingOffer);
  const pending = recovery.pending;
  const setPending = (next: PendingOffer | null) => setRecovery({ pending: next, unavailable: false });
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const [message, setMessage] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  useEffect(() => { mountedRef.current = true; return () => { mountedRef.current = false; }; }, []);
  useEffect(() => { const timer = window.setTimeout(() => setSearch(userInput.trim()), 300); return () => window.clearTimeout(timer); }, [userInput]);
  const users = useQuery({ queryKey: ['offer-user-search', search], queryFn: () => listUsers(search, 'Active', 0), enabled: search.length >= 2 && !values.user, retry: false });
  const currencies = useQuery({ queryKey: ['wallet-currencies'], queryFn: getCurrencies, retry: false });
  const availability = useQuery({ queryKey: ['offer-wallets', values.user?.id], queryFn: () => getAvailability(values.user!.id), enabled: Boolean(values.user), retry: false });
  const wallets = availability.data?.wallets ?? [];
  const activeWallets = wallets.filter((wallet) => wallet.status === 'ACTIVE');
  const rate = indicativeRate(values.amount, values.receiveAmount);
  const searchPending = !values.user && userInput.trim() !== search;

  /** Update a field and clear its validation error when the operator edits it. */
  function updateField(field: keyof Omit<OfferForm, 'user' | 'autoExpire'>, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined, ...(field === 'fromCurrency' && { toCurrency: undefined }) }));
  }

  /** Validate available currencies and open a confirmation before reserving funds. */
  function reviewOffer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (availability.isError || availability.isFetching || currencies.isError || currencies.isFetching) {
      setMessage('Refresh the user’s wallets and supported currencies before creating an offer.');
      return;
    }
    const next = validate(values);
    if (!activeWallets.some((wallet) => wallet.currency === values.fromCurrency)) next.fromCurrency = 'Choose an active sending wallet.';
    if (!currencies.data?.includes(values.toCurrency)) next.toCurrency = 'Choose a supported receiving currency.';
    else if (!activeWallets.some((wallet) => wallet.currency === values.toCurrency)) next.toCurrency = 'An active receiving wallet is required for settlement.';
    setErrors(next);
    if (Object.keys(next).length === 0 && !pending && !recovery.unavailable) setReviewOpen(true);
  }

  /** Send one saved request, preserving it whenever a prior or current result is uncertain. */
  async function sendOffer(attempt: PendingOffer) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setMessage(''); setReviewOpen(false);
    try {
      // Save before the network call: the service and Wallet use this key to deduplicate retries.
      sessionStorage.setItem(PENDING_KEY, JSON.stringify(attempt));
    } catch {
      setMessage('Browser session storage is unavailable. Enable it before creating an offer.');
      busyRef.current = false; setBusy(false); return;
    }
    setPending(attempt);
    try {
      const result = await createOffer(attempt.userId, attempt.key, attempt.payload);
      sessionStorage.removeItem(PENDING_KEY);
      setPending(null);
      await queryClient.invalidateQueries({ queryKey: ['offers'] });
      if (mountedRef.current) navigate('/offers', { state: { createdOfferId: result.offerId, createdUserId: attempt.userId } });
    } catch (error) {
      const ambiguous = attempt.uncertain || uncertainOutcome(error) || (error instanceof OfferApiError && error.status === 409);
      if (ambiguous) {
        const saved = { ...attempt, uncertain: true };
        try { sessionStorage.setItem(PENDING_KEY, JSON.stringify(saved)); } catch { /* Keep the original marker if storage becomes unavailable. */ }
        setPending(saved);
        setMessage(error instanceof Error ? error.message : 'The offer result could not be confirmed.');
      } else {
        try { sessionStorage.removeItem(PENDING_KEY); setPending(null); }
        catch { setPending({ ...attempt, uncertain: true }); }
        setMessage(attempt.payload.autoExpire === false && error instanceof OfferApiError && error.validationErrors?.expiresAt
          ? 'The Offer service requires an expiry date. Select automatic expiry and choose a date and time.'
          : error instanceof Error ? error.message : 'Unable to create the offer.');
      }
    } finally { busyRef.current = false; setBusy(false); }
  }

  /** Refresh wallet eligibility, then submit the reviewed terms with a new request key. */
  async function confirmOffer() {
    if (!values.user || pending || recovery.unavailable || busyRef.current) return;
    busyRef.current = true; setBusy(true);
    let attempt: PendingOffer | null = null;
    try {
      // The service remains authoritative; this refresh reduces stale wallet decisions before the write.
      const [walletResult, currencyResult] = await Promise.all([availability.refetch(), currencies.refetch()]);
      if (!mountedRef.current) return;
      const currentWallets = walletResult.data?.wallets ?? [];
      if (walletResult.isError || currencyResult.isError || walletResult.data?.userId !== values.user.id ||
        !currentWallets.some((wallet) => wallet.status === 'ACTIVE' && wallet.currency === values.fromCurrency) ||
        !currentWallets.some((wallet) => wallet.status === 'ACTIVE' && wallet.currency === values.toCurrency) ||
        !currencyResult.data?.includes(values.toCurrency) || Object.keys(validate(values)).length > 0) {
        setReviewOpen(false);
        setMessage('The offer details or wallet information need to be reviewed again.');
        return;
      }
      const expiry = values.autoExpire ? { expiresAt: new Date(values.expiresAt).toISOString() } : { autoExpire: false };
      const payload: CreateOfferPayload = { fromCurrency: values.fromCurrency, toCurrency: values.toCurrency,
        amount: values.amount, expectedReceiveAmount: values.receiveAmount, minMatchAmount: values.minimum || null,
        maxMatchAmount: values.maximum || null, ...expiry };
      attempt = { userId: values.user.id, userLabel: `${values.user.name} · ${values.user.email}`, key: crypto.randomUUID(), payload, uncertain: false };
    } catch {
      if (mountedRef.current) { setReviewOpen(false); setMessage('Unable to verify wallet information or create a request ID. No offer was sent.'); }
    } finally { busyRef.current = false; if (mountedRef.current) setBusy(false); }
    if (attempt && mountedRef.current) void sendOffer(attempt);
  }

  /** Allow an operator to close recovery only after explicitly reviewing the offer and wallet. */
  function dismissPending() {
    if (!acknowledged || busyRef.current) return;
    try { sessionStorage.removeItem(PENDING_KEY); setPending(null); setAcknowledged(false); setMessage(''); }
    catch { setMessage('Browser session storage is unavailable; the recovery request cannot be cleared.'); }
  }

  const summary = [
    ['User', values.user ? `${values.user.name} · ${values.user.email}` : 'Not selected'],
    ['Sending', values.amount ? `${values.amount} ${values.fromCurrency}` : 'Not set'],
    ['Receiving', values.receiveAmount ? `${values.receiveAmount} ${values.toCurrency}` : 'Not set'],
    ['Indicative rate', rate === '—' ? rate : `1 ${values.fromCurrency} = ${rate} ${values.toCurrency}`],
    ['Minimum match', values.minimum ? `${values.minimum} ${values.fromCurrency}` : 'Not set'],
    ['Maximum match', values.maximum ? `${values.maximum} ${values.fromCurrency}` : 'Not set'],
    ['Expiry', values.autoExpire ? (values.expiresAt ? new Date(values.expiresAt).toLocaleString() : 'Choose a date and time') : 'No expiry'],
  ];

  return <Box>
    <Button component={RouterLink} to="/offers" startIcon={<ArrowBackRoundedIcon />} sx={{ mb: 2, ml: -1 }}>Back to offers</Button>
    <Typography component="h1" variant="h4" sx={{ mb: 0.75 }}>Create offer</Typography>
    <Typography color="text.secondary" sx={{ mb: 3 }}>Prepare an offer on behalf of a user and review it before creating it.</Typography>
    {message && <Alert severity={pending ? 'warning' : 'error'} sx={{ mb: 2 }}>{message}</Alert>}
    {recovery.unavailable && <Alert severity="error" sx={{ mb: 3 }}>Offer creation is unavailable because the recovery record could not be read. Check browser session storage before proceeding.</Alert>}
    {pending && <Alert severity="warning" sx={{ mb: 3 }}>
      <Typography fontWeight={700}>{busy ? 'Creating offer…' : 'Offer creation needs review'}</Typography>
      <Typography variant="body2">{busy ? 'Waiting for the Offer service to respond.' : 'The request may have created an offer or reserved funds. Retry with this original request and key, or check the user’s offers and wallet before clearing it.'}</Typography>
      {!busy && pending.payload.expiresAt && <Typography variant="body2">After the expiry time, check the user’s offers and wallet to establish the outcome.</Typography>}
      <Typography variant="body2" sx={{ mt: 1 }}>User: {pending.userLabel || pending.userId} ({pending.userId}) · Sending: {pending.payload.amount} {pending.payload.fromCurrency} · Receiving: {pending.payload.expectedReceiveAmount} {pending.payload.toCurrency} · Expiry: {pending.payload.expiresAt ? new Date(pending.payload.expiresAt).toLocaleString() : 'No expiry'}</Typography>
      <Typography variant="body2">Minimum: {pending.payload.minMatchAmount ?? 'None'} · Maximum: {pending.payload.maxMatchAmount ?? 'None'} · Request key: {pending.key}</Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} sx={{ mt: 1.5 }}>
        <Button size="small" variant="outlined" disabled={busy} startIcon={busy ? <CircularProgress size={16} /> : undefined} onClick={() => void sendOffer({ ...pending, uncertain: true })}>{busy ? 'Creating…' : 'Retry original request'}</Button>
        <Button size="small" component={RouterLink} to="/offers" state={{ createdUserId: pending.userId }}>Check user’s offers</Button>
      </Stack>
      <Box component="label" sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1.5, typography: 'body2' }}><input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />I reviewed the user’s offers and wallet and understand the outcome may still be unresolved.</Box>
      <Button size="small" disabled={!acknowledged || busy} onClick={dismissPending}>Clear recovery request</Button>
    </Alert>}
    <Box component="form" onSubmit={reviewOffer} noValidate>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1.65fr) minmax(300px, 1fr)' }, gap: 3, alignItems: 'start' }}>
        <Stack spacing={2.5}>
          <Card variant="outlined" sx={{ p: { xs: 2.5, md: 3 } }}><Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2.5 }}><PersonOutlineRoundedIcon color="primary" /><Box><Typography component="h2" variant="h6">Offer owner</Typography><Typography variant="body2" color="text.secondary">Search active users by name or email.</Typography></Box></Stack>
            <Autocomplete options={searchPending ? [] : users.data?.content ?? []} value={values.user} inputValue={userInput} filterOptions={(options) => options}
              isOptionEqualToValue={(option, value) => option.id === value.id} getOptionLabel={(user) => `${user.name} · ${user.email}`}
              onInputChange={(_, value, reason) => {
                if (reason === 'input' || reason === 'clear') {
                  setUserInput(value);
                  // Text edits must invalidate the prior owner before any wallet can be reserved.
                  if (values.user) setValues((current) => ({ ...current, user: null, fromCurrency: '' }));
                }
              }}
              onChange={(_, user) => { setValues((current) => ({ ...current, user, fromCurrency: '' })); setUserInput(user ? `${user.name} · ${user.email}` : ''); setErrors((current) => ({ ...current, user: undefined })); }}
              loading={searchPending || users.isFetching} disabled={Boolean(pending) || busy} noOptionsText={search.length < 2 ? 'Type at least two characters' : users.isError ? 'Unable to load users' : 'No users found'}
              renderInput={(params) => <TextField {...params} required label="User" error={Boolean(errors.user || users.isError)} helperText={errors.user || (users.isError ? 'Unable to search users. Try again.' : 'Search by name or email; up to 20 results are shown.')} />} />
          </Card>
          <Card variant="outlined" sx={{ p: { xs: 2.5, md: 3 } }}><Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2.5 }}><SwapHorizRoundedIcon color="primary" /><Box><Typography component="h2" variant="h6">Exchange details</Typography><Typography variant="body2" color="text.secondary">Amounts are before fees.</Typography></Box></Stack>
            {availability.isError && <Alert severity="error" sx={{ mb: 2 }} action={<Button size="small" onClick={() => void availability.refetch()}>Retry</Button>}>Unable to load the user’s wallets.</Alert>}
            {currencies.isError && <Alert severity="error" sx={{ mb: 2 }} action={<Button size="small" onClick={() => void currencies.refetch()}>Retry</Button>}>Unable to load supported currencies.</Alert>}
            {values.user && availability.data && activeWallets.length < 2 && <Alert severity="info" sx={{ mb: 2 }}>The user needs active wallets for both currencies to settle an exchange. <Button size="small" component={RouterLink} to={`/users-wallets/${values.user.id}`}>View user wallets</Button></Alert>}
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'minmax(0, 1fr) 160px' }, gap: 2, mb: 2.5 }}>
              <TextField required fullWidth label="Amount to send" value={values.amount} onChange={(event) => updateField('amount', event.target.value)} error={Boolean(errors.amount)} helperText={errors.amount || 'Funds are reserved from the sending wallet.'} disabled={Boolean(pending) || busy} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
              <TextField select required fullWidth label="Sending currency" value={values.fromCurrency} onChange={(event) => updateField('fromCurrency', event.target.value)} error={Boolean(errors.fromCurrency)} helperText={errors.fromCurrency || (!values.user ? 'Select a user first.' : availability.isFetching ? 'Loading wallets…' : activeWallets.length ? 'Active wallets' : 'No active wallets found.')} disabled={Boolean(pending) || busy || !values.user || availability.isFetching || availability.isError}>{activeWallets.map((wallet) => <MenuItem key={wallet.currency} value={wallet.currency}>{wallet.currency}</MenuItem>)}</TextField>
              <TextField required fullWidth label="Expected amount to receive" value={values.receiveAmount} onChange={(event) => updateField('receiveAmount', event.target.value)} error={Boolean(errors.receiveAmount)} helperText={errors.receiveAmount || 'Requested amount before fees.'} disabled={Boolean(pending) || busy} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
              <TextField select required fullWidth label="Receiving currency" value={values.toCurrency} onChange={(event) => updateField('toCurrency', event.target.value)} error={Boolean(errors.toCurrency)} helperText={errors.toCurrency || 'An active receiving wallet is required.'} disabled={Boolean(pending) || busy || currencies.isFetching || currencies.isError}>{(currencies.data ?? []).map((currency) => <MenuItem key={currency} value={currency}>{currency}</MenuItem>)}</TextField>
            </Box>
            {values.fromCurrency && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Available balance: {wallets.find((wallet) => wallet.currency === values.fromCurrency)?.availableBalance} {values.fromCurrency}</Typography>}
            <Box sx={{ p: 2, borderRadius: 2, bgcolor: 'action.hover' }}><Typography variant="body2" color="text.secondary">Indicative rate · based on entered amounts</Typography><Typography fontWeight={700} sx={{ mt: 0.5 }}>{rate === '—' ? 'Enter amounts to calculate' : `1 ${values.fromCurrency} = ${rate} ${values.toCurrency}`}</Typography></Box>
          </Card>
          <Card variant="outlined" sx={{ p: { xs: 2.5, md: 3 } }}><Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2.5 }}><TuneRoundedIcon color="primary" /><Box><Typography component="h2" variant="h6">Matching preferences</Typography><Typography variant="body2" color="text.secondary">Optional limits for individual matches.</Typography></Box></Stack>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 2.5 }}>
              <TextField fullWidth label="Minimum match amount" value={values.minimum} onChange={(event) => updateField('minimum', event.target.value)} error={Boolean(errors.minimum)} helperText={errors.minimum || `Optional · in ${values.fromCurrency || 'sending currency'}`} disabled={Boolean(pending) || busy} slotProps={{ htmlInput: { inputMode: 'decimal' }, input: { endAdornment: <InputAdornment position="end">{values.fromCurrency}</InputAdornment> } }} />
              <TextField fullWidth label="Maximum match amount" value={values.maximum} onChange={(event) => updateField('maximum', event.target.value)} error={Boolean(errors.maximum)} helperText={errors.maximum || `Optional · in ${values.fromCurrency || 'sending currency'}`} disabled={Boolean(pending) || busy} slotProps={{ htmlInput: { inputMode: 'decimal' }, input: { endAdornment: <InputAdornment position="end">{values.fromCurrency}</InputAdornment> } }} />
              <Box sx={{ gridColumn: '1 / -1' }}>
                <FormControlLabel label="Expire automatically" control={<Checkbox checked={values.autoExpire}
                  onChange={(_, autoExpire) => {
                    setValues((current) => ({ ...current, autoExpire }));
                    setErrors((current) => ({ ...current, expiresAt: undefined }));
                  }} disabled={Boolean(pending) || busy} />} />
                {values.autoExpire && <DateTimeField required label="Offer expires" value={values.expiresAt}
                  onChange={(value) => updateField('expiresAt', value)} error={Boolean(errors.expiresAt)}
                  helperText={errors.expiresAt || 'Select a future date and time.'} disabled={Boolean(pending) || busy} />}
              </Box>
            </Box>
          </Card>
        </Stack>
        <Card variant="outlined" sx={{ p: { xs: 2.5, md: 3 }, minWidth: 0 }}><Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}><Typography component="h2" variant="h6">Offer summary</Typography><Chip size="small" label="Review" /></Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>Details update as you enter them.</Typography><Divider />
          {summary.map(([label, value]) => <Stack key={label} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 1.2, borderBottom: '1px solid', borderColor: 'divider' }}><Typography variant="body2" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={650} sx={{ textAlign: 'right', overflowWrap: 'anywhere' }}>{value}</Typography></Stack>)}
          <Alert severity="info" sx={{ mt: 2 }}>Fees are calculated separately for each participant when matched.</Alert>
        </Card>
      </Box>
      <Stack direction={{ xs: 'column-reverse', sm: 'row' }} justifyContent="flex-end" spacing={1.5} sx={{ mt: 3 }}><Button component={RouterLink} to="/offers">Cancel</Button><Button type="submit" variant="contained" disabled={Boolean(pending) || recovery.unavailable || busy || currencies.isFetching || currencies.isError || availability.isFetching || availability.isError}>Review offer</Button></Stack>
    </Box>
    <Dialog open={reviewOpen} onClose={() => setReviewOpen(false)} fullWidth maxWidth="sm" aria-labelledby="review-offer-title"><DialogTitle id="review-offer-title">Review offer</DialogTitle><DialogContent>
      <Alert severity="warning" sx={{ mb: 2 }}>Creating this offer reserves the sending amount and makes the offer available for customers to select. The new exchange flow uses a quote and confirmation before settlement.</Alert>
      {summary.map(([label, value]) => <Stack key={label} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 1, borderBottom: '1px solid', borderColor: 'divider' }}><Typography variant="body2" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={650} sx={{ textAlign: 'right', overflowWrap: 'anywhere' }}>{value}</Typography></Stack>)}
      <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>The displayed rate is indicative. Participant fees are calculated separately when matching.</Typography>
    </DialogContent><DialogActions><Button disabled={busy} onClick={() => setReviewOpen(false)}>Back to editing</Button><Button disabled={busy} onClick={() => void confirmOffer()} variant="contained">{busy ? <CircularProgress size={20} /> : 'Create offer'}</Button></DialogActions></Dialog>
  </Box>;
}
