import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
import { amountHint, displayAmount, type MinorUnits } from '../../../shared/utils/matchAmount';
import { currencyMetadataQuery, getAvailability, listUsers } from '../../users-wallets/api/usersApi';
import type { UserRecord } from '../../users-wallets/types';
import { createOffer, OfferApiError, previewCreatorFee, submitSavedOffer, uncertainOutcome, type CreateOfferPayload } from '../api/offersApi';
import { indicativeRate, validateOfferAmounts, type OfferAmounts } from '../offerAmounts';

interface OfferForm extends OfferAmounts {
  user: UserRecord | null;
  autoExpire: boolean;
  expiresAt: string;
}
interface PendingOffer { userId: string; userLabel: string; key: string; payload: CreateOfferPayload; uncertain: boolean }
type FieldErrors = Partial<Record<keyof OfferAmounts | 'user' | 'expiresAt', string>>;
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
      (saved.payload.creatorFeeConfigId !== undefined && !uuid.test(saved.payload.creatorFeeConfigId)) ||
      !(saved.payload.minMatchAmount === null || typeof saved.payload.minMatchAmount === 'string') ||
      !(saved.payload.maxMatchAmount === null || typeof saved.payload.maxMatchAmount === 'string')) throw new Error('Invalid saved request');
    // A reload may interrupt a request after it was sent, regardless of its previous flag.
    return { pending: { ...saved, uncertain: true }, unavailable: false };
  } catch { return { pending: null, unavailable: true }; }
}

/** Check owner, terms at the active currency scales and expiry before review and confirmation. */
function validate(values: OfferForm, minorUnits: MinorUnits): FieldErrors {
  const errors: FieldErrors = validateOfferAmounts(values, minorUnits);
  if (!values.user) errors.user = 'Select a user.';
  if (!values.fromCurrency) errors.fromCurrency = 'Select a wallet currency.';
  if (!values.toCurrency || values.fromCurrency === values.toCurrency) errors.toCurrency = 'Choose a different receiving currency.';
  if (values.autoExpire) {
    const expiry = Date.parse(values.expiresAt);
    if (!Number.isFinite(expiry) || expiry <= Date.now()) errors.expiresAt = 'Choose a future date and time.';
  }
  return errors;
}

/** Review new offers at current currency precision and preserve the original request across uncertain outcomes. */
export default function CreateOfferPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [values, setValues] = useState<OfferForm>(emptyValues);
  const [userInput, setUserInput] = useState('');
  const [search, setSearch] = useState('');
  const [errors, setErrors] = useState<FieldErrors>({});
  const [reviewOpen, setReviewOpen] = useState(false);
  const price = useMutation({
    mutationFn: ({ owner, terms, units }: { owner: string; terms: OfferForm; units: MinorUnits }) =>
      previewCreatorFee(owner, terms, units),
    retry: false,
  });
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
  const currencies = useQuery({ ...currencyMetadataQuery, enabled: !pending });
  const supported = currencies.data?.currencies ?? [];
  const minorUnits = currencies.data?.minorUnits ?? {};
  const availability = useQuery({ queryKey: ['offer-wallets', values.user?.id], queryFn: () => getAvailability(values.user!.id), enabled: Boolean(values.user), retry: false });
  const wallets = availability.data?.wallets ?? [];
  const activeWallets = wallets.filter((wallet) => wallet.status === 'ACTIVE' && supported.includes(wallet.currency));
  const rate = indicativeRate(values, minorUnits);
  const balance = activeWallets.find((wallet) => wallet.currency === values.fromCurrency)?.availableBalance;
  const searchPending = !values.user && userInput.trim() !== search;

  /** Clear stale amount and limit errors when a new currency or amount changes the valid range. */
  function updateField(field: keyof Omit<OfferForm, 'user' | 'autoExpire'>, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined,
      ...(field === 'fromCurrency' && { toCurrency: undefined, amount: undefined, minimum: undefined }),
      ...(field === 'toCurrency' && { receiveAmount: undefined }),
      ...(field !== 'expiresAt' && { maximum: undefined }),
    }));
  }

  /** Require eligible wallets and load a fresh private creator price for each review. */
  function reviewOffer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (availability.isError || availability.isFetching || currencies.isError || currencies.isFetching) {
      setMessage('Refresh the user’s wallets and supported currencies before creating an offer.');
      return;
    }
    const next = validate(values, minorUnits);
    if (!activeWallets.some((wallet) => wallet.currency === values.fromCurrency)) next.fromCurrency = 'Choose an active sending wallet.';
    if (!supported.includes(values.toCurrency)) next.toCurrency = 'Choose a supported receiving currency.';
    else if (!activeWallets.some((wallet) => wallet.currency === values.toCurrency)) next.toCurrency = 'An active receiving wallet is required for settlement.';
    setErrors(next);
    if (Object.keys(next).length === 0 && values.user && !pending && !recovery.unavailable) {
      setMessage('');
      setReviewOpen(true);
      price.mutate({ owner: values.user.id, terms: values, units: minorUnits });
    }
  }

  /** Persist before sending. Only the explicit recovery action reuses the prior key without new terms. */
  async function sendOffer(attempt: PendingOffer, precision: MinorUnits | 'replay') {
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
      const result = await (precision === 'replay'
        ? submitSavedOffer(attempt.userId, attempt.key, attempt.payload)
        : createOffer(attempt.userId, attempt.key, attempt.payload, precision));
      sessionStorage.removeItem(PENDING_KEY);
      setPending(null);
      await queryClient.invalidateQueries({ queryKey: ['offers'] });
      if (mountedRef.current) navigate('/offers', { state: { createdOfferId: result.offerId, createdUserId: attempt.userId } });
    } catch (error) {
      // A confirmed price change rejects a fresh instruction before any reservation. Preserve uncertain replays.
      const changed = error instanceof OfferApiError && !error.ambiguous && error.confirmedRefusal;
      const ambiguous = attempt.uncertain || (!changed && uncertainOutcome(error));
      if (ambiguous) {
        const saved = { ...attempt, uncertain: true };
        try { sessionStorage.setItem(PENDING_KEY, JSON.stringify(saved)); } catch { /* Keep the original marker if storage becomes unavailable. */ }
        setPending(saved);
        setMessage(error instanceof Error ? error.message : 'The offer result could not be confirmed.');
      } else {
        try { sessionStorage.removeItem(PENDING_KEY); setPending(null); }
        catch { setPending({ ...attempt, uncertain: true }); }
        setMessage(changed ? 'The creator fee changed. Review the new price before creating an offer.'
          : error instanceof Error ? error.message : 'Unable to create the offer.');
      }
    } finally { busyRef.current = false; setBusy(false); }
  }

  /** Refresh wallet eligibility and precision, then submit the unchanged reviewed amounts with a new key. */
  async function confirmOffer() {
    if (!values.user || !price.isSuccess || price.variables.terms !== values || pending || recovery.unavailable || busyRef.current) return;
    busyRef.current = true; setBusy(true);
    let submission: { attempt: PendingOffer; precision: MinorUnits } | null = null;
    try {
      // The service remains authoritative; this refresh reduces stale wallet decisions before the write.
      const [walletResult, currencyResult] = await Promise.all([availability.refetch(), currencies.refetch()]);
      if (!mountedRef.current) return;
      const currentWallets = walletResult.data?.wallets ?? [];
      if (walletResult.isError || currencyResult.isError || walletResult.data?.userId !== values.user.id ||
        currencyResult.data?.minorUnits[values.fromCurrency] !== price.variables.units[values.fromCurrency] ||
        currencyResult.data?.minorUnits[values.toCurrency] !== price.variables.units[values.toCurrency] ||
        !currentWallets.some((wallet) => wallet.status === 'ACTIVE' && wallet.currency === values.fromCurrency) ||
        !currentWallets.some((wallet) => wallet.status === 'ACTIVE' && wallet.currency === values.toCurrency) ||
        !currencyResult.data?.currencies.includes(values.fromCurrency) || !currencyResult.data.currencies.includes(values.toCurrency) ||
        Object.keys(validate(values, currencyResult.data.minorUnits)).length > 0) {
        setReviewOpen(false);
        setMessage('The offer details or wallet information need to be reviewed again.');
        return;
      }
      const expiry = values.autoExpire ? { expiresAt: new Date(values.expiresAt).toISOString() } : { autoExpire: false };
      const payload: CreateOfferPayload = { fromCurrency: values.fromCurrency, toCurrency: values.toCurrency,
        amount: values.amount, expectedReceiveAmount: values.receiveAmount, minMatchAmount: values.minimum || null,
        maxMatchAmount: values.maximum || null, creatorFeeConfigId: price.data.feeConfigId, ...expiry };
      const attempt = { userId: values.user.id, userLabel: `${values.user.name} · ${values.user.email}`, key: crypto.randomUUID(), payload, uncertain: false };
      submission = { attempt, precision: currencyResult.data.minorUnits };
    } catch {
      if (mountedRef.current) { setReviewOpen(false); setMessage('Unable to verify wallet information or create a request ID. No offer was sent.'); }
    } finally { busyRef.current = false; if (mountedRef.current) setBusy(false); }
    if (submission && mountedRef.current) void sendOffer(submission.attempt, submission.precision);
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
    ['Gross receipt', values.receiveAmount ? `${values.receiveAmount} ${values.toCurrency}` : 'Not set'],
    ['Indicative rate', rate === '—' ? rate : `1 ${values.fromCurrency} = ${rate} ${values.toCurrency}`],
    ['Minimum match', values.minimum ? `${values.minimum} ${values.fromCurrency}` : 'Not set'],
    ['Maximum match', values.maximum ? `${values.maximum} ${values.fromCurrency}` : 'Not set'],
    ['Expiry', values.autoExpire ? (values.expiresAt ? new Date(values.expiresAt).toLocaleString() : 'Choose a date and time') : 'No expiry'],
  ];

  return <Box>
    <Button component={RouterLink} to="/offers" startIcon={<ArrowBackRoundedIcon />} sx={{ mb: 2, ml: -1 }}>Back to offers</Button>
    <Typography component="h1" variant="h4" sx={{ mb: 0.75 }}>Create offer</Typography>
    <Typography color="text.secondary" sx={{ mb: 3 }}>Prepare an offer on behalf of a user and review it before creating it.</Typography>
    {message && !pending && <Alert severity="error" sx={{ mb: 2 }}>{message}</Alert>}
    {recovery.unavailable && <Alert severity="error" sx={{ mb: 3 }}>Offer creation is unavailable because the recovery record could not be read. Check browser session storage before proceeding.</Alert>}
    {pending && <Alert severity="warning" sx={{ mb: 3 }}>
      <Typography fontWeight={700}>{busy ? 'Creating offer…' : 'Offer creation needs review'}</Typography>
      {message && <Typography sx={{ overflowWrap: 'anywhere' }}>{message}</Typography>}
      <Typography variant="body2">{busy ? 'Waiting for the Offer service to respond.' : 'The request may have created an offer or reserved funds. Retry with this original request and key, or check the user’s offers and wallet before clearing it.'}</Typography>
      {!busy && pending.payload.expiresAt && <Typography variant="body2">You can retry the original request after expiry to check for a committed offer. This cannot reopen an expired offer.</Typography>}
      <Typography variant="body2" sx={{ mt: 1 }}>User: {pending.userLabel || pending.userId} ({pending.userId}) · Sending: {pending.payload.amount} {pending.payload.fromCurrency} · Receiving: {pending.payload.expectedReceiveAmount} {pending.payload.toCurrency} · Expiry: {pending.payload.expiresAt ? new Date(pending.payload.expiresAt).toLocaleString() : 'No expiry'}</Typography>
      <Typography variant="body2">Minimum: {pending.payload.minMatchAmount ?? 'None'} · Maximum: {pending.payload.maxMatchAmount ?? 'None'}</Typography>
      <Stack direction={{ xs: 'column', sm: 'row' }} gap={1} sx={{ mt: 1.5 }}>
        <Button size="small" variant="outlined" disabled={busy} startIcon={busy ? <CircularProgress size={16} /> : undefined} onClick={() => void sendOffer({ ...pending, uncertain: true }, 'replay')}>{busy ? 'Creating…' : 'Retry original request'}</Button>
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
              renderInput={(params) => <TextField {...params} required label="User" error={Boolean(errors.user || users.isError)} helperText={errors.user || (users.isError ? users.error.message : 'Search by name or email; up to 20 results are shown.')} />} />
          </Card>
          <Card variant="outlined" sx={{ p: { xs: 2.5, md: 3 } }}><Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2.5 }}><SwapHorizRoundedIcon color="primary" /><Box><Typography component="h2" variant="h6">Exchange details</Typography><Typography variant="body2" color="text.secondary">Each match must be at least 0.01 in both currencies before fees.</Typography></Box></Stack>
            {availability.isError && <Alert severity="error" sx={{ mb: 2 }} action={<Button size="small" onClick={() => void availability.refetch()}>Retry</Button>}>{availability.error.message}</Alert>}
            {currencies.isError && <Alert severity="error" sx={{ mb: 2 }} action={<Button size="small" onClick={() => void currencies.refetch()}>Retry</Button>}>{currencies.error.message}</Alert>}
            {values.user && availability.data && currencies.isSuccess && activeWallets.length < 2 && <Alert severity="info" sx={{ mb: 2 }}>The user needs active wallets for both currencies to settle an exchange. <Button size="small" component={RouterLink} to={`/users-wallets/${values.user.id}`}>View user wallets</Button></Alert>}
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'minmax(0, 1fr) 194px' }, gap: 2, mb: 2.5 }}>
              <TextField required fullWidth label="Amount to send" value={values.amount} onChange={(event) => updateField('amount', event.target.value)}
                error={Boolean(errors.amount)} helperText={errors.amount || (values.fromCurrency ? amountHint(values.fromCurrency, minorUnits[values.fromCurrency]) : 'Funds are reserved from the sending wallet.')}
                disabled={Boolean(pending) || busy} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
              <TextField select required fullWidth label="Sending currency" value={values.fromCurrency} onChange={(event) => updateField('fromCurrency', event.target.value)}
                error={Boolean(errors.fromCurrency)} helperText={errors.fromCurrency || (!values.user ? 'Select a user first.' : availability.isFetching || currencies.isFetching ? 'Loading wallets…' : activeWallets.length ? 'Active wallets' : 'No active wallets found.')}
                disabled={Boolean(pending) || busy || !values.user || availability.isFetching || availability.isError || currencies.isFetching || currencies.isError}>
                {activeWallets.map((wallet) => <MenuItem key={wallet.currency} value={wallet.currency}>{wallet.currency}</MenuItem>)}
              </TextField>
              <TextField required fullWidth label="Expected amount to receive" value={values.receiveAmount} onChange={(event) => updateField('receiveAmount', event.target.value)}
                error={Boolean(errors.receiveAmount)} helperText={errors.receiveAmount || (values.toCurrency ? amountHint(values.toCurrency, minorUnits[values.toCurrency]) : 'Requested amount before fees.')}
                disabled={Boolean(pending) || busy} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
              <TextField select required fullWidth label="Receiving currency" value={values.toCurrency} onChange={(event) => updateField('toCurrency', event.target.value)}
                error={Boolean(errors.toCurrency)} helperText={errors.toCurrency || 'An active receiving wallet is required.'} disabled={Boolean(pending) || busy || currencies.isFetching || currencies.isError}>
                {supported.map((currency) => <MenuItem key={currency} value={currency}>{currency}</MenuItem>)}
              </TextField>
            </Box>
            {balance !== undefined && <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Available balance: {displayAmount(balance, minorUnits[values.fromCurrency])} {values.fromCurrency}</Typography>}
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
      {price.isPending && <Typography role="status" sx={{ mt: 2 }}>Checking the creator fee…</Typography>}
      {price.isError && <Alert severity="error" sx={{ mt: 2 }}>{price.error.message} Return to editing and review again.</Alert>}
      {price.isSuccess && <Stack role="status" spacing={0.5} sx={{ mt: 2 }}>
        <Typography fontWeight={650}>Largest single match · Fee version {price.data.version}</Typography>
        <Typography>Wallet debit · {price.data.sendAmount} {values.fromCurrency}</Typography>
        <Typography>Gross receipt · {displayAmount(price.data.receiveAmount, minorUnits[values.toCurrency])} {values.toCurrency}</Typography>
        <Typography>Creator fee · {price.data.feeAmount} {values.toCurrency}</Typography>
        <Typography fontWeight={700}>Net receipt · {price.data.netReceiveAmount} {values.toCurrency}</Typography>
        <Typography variant="body2" color="text.secondary">This rule applies to each settled match. A flat fee applies again for each partial fill, so the total may vary.</Typography>
      </Stack>}
    </DialogContent><DialogActions><Button disabled={busy} onClick={() => setReviewOpen(false)}>Back to editing</Button><Button disabled={busy || !price.isSuccess || price.variables.terms !== values} onClick={() => void confirmOffer()} variant="contained">{busy ? <CircularProgress size={20} /> : 'Create offer'}</Button></DialogActions></Dialog>
  </Box>;
}
