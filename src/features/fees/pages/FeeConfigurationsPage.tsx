import { useEffect, useRef, useState, type FormEvent } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import ArrowForwardIosRoundedIcon from '@mui/icons-material/ArrowForwardIosRounded';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import {
  Alert, Box, Button, ButtonBase, Card, Chip, CircularProgress, Dialog, DialogActions,
  DialogContent, DialogTitle, Divider, FormControl, InputLabel, MenuItem, Select,
  Stack, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { activateFeeConfig, activationRestriction, feeTypes, FeeApiError, isExchangeFee, listFeeConfigs, uncertainFeeWrite } from '../api/feesApi';
import FundingPreview from '../components/FundingPreview';
import RoundingChargeSetting from '../components/RoundingChargeSetting';
import type { FeeConfiguration, FeeStatus, FeeType } from '../api/feesApi';

const ACTIVATION_KEY = 'p2p-admin.pending-fee-activation';

interface PendingActivation { id: string; type: FeeType; currency: string }
interface ActivationReview { selected: FeeConfiguration | undefined; active: FeeConfiguration[] }

/** Restore an unresolved activation, retaining its context across page reloads. */
function readPendingActivation(): PendingActivation | null {
  try {
    const raw = sessionStorage.getItem(ACTIVATION_KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as PendingActivation;
    return typeof saved.id === 'string' && feeTypes.includes(saved.type) && typeof saved.currency === 'string' ? saved : null;
  } catch { return null; }
}

/** Only historical transaction rules can lack a specific receiving currency. */
function feeAmountCurrency(config: FeeConfiguration) {
  if (config.type !== 'Transaction') return config.currency;
  if (!config.feeCurrency) return 'fee currency';
  return config.feeCurrency === 'Receiving currency' ? 'receiving currency' : config.currency;
}

/** Format the exact service value without converting financial decimals to floating point. */
function displayValue(config: FeeConfiguration) {
  return config.method === 'Percentage' ? `${config.value}%` : `${config.value} ${feeAmountCurrency(config)}`;
}

/** Display service timestamps in the operator's local time. */
function displayEffectiveDate(value: string) {
  const timestamp = new Date(value);
  if (Number.isNaN(timestamp.getTime())) return value;
  return `${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp)} (local time)`;
}

/** Render a compact configuration status badge. */
function FeeStatusChip({ status }: { status: FeeStatus }) {
  return <Chip size="small" label={status} color={status === 'Active' ? 'success' : 'default'}
    variant={status === 'Active' ? 'filled' : 'outlined'} sx={{ fontWeight: 650, width: 'fit-content' }} />;
}

/** Render a label and value in the selected configuration panel. */
function DetailRow({ label, value }: { label: string; value: string | number }) {
  return <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ py: 1.2 }}>
    <Typography variant="body2" color="text.secondary">{label}</Typography>
    <Typography variant="body2" fontWeight={650} textAlign="right" sx={{ overflowWrap: 'anywhere' }}>{value}</Typography>
  </Stack>;
}

/** Manage versioned prices by role and currency, with independent global rounding and activation recovery. */
export default function FeeConfigurationsPage() {
  const location = useLocation();
  const navigation = location.state as { createdFeeId?: string; createdFeeType?: FeeType } | null;
  const [pending, setPending] = useState<PendingActivation | null>(readPendingActivation);
  const [type, setType] = useState<FeeType>(pending?.type ?? navigation?.createdFeeType ?? 'Offer creator');
  const [currency, setCurrency] = useState(pending?.currency ?? '');
  const [currencyInput, setCurrencyInput] = useState(pending?.currency ?? '');
  const [currencyError, setCurrencyError] = useState('');
  const [status, setStatus] = useState<'All' | FeeStatus>('All');
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState(navigation?.createdFeeId ?? '');
  const [confirmation, setConfirmation] = useState<FeeConfiguration | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState('');
  const [review, setReview] = useState<ActivationReview | null>(null);
  const [reviewing, setReviewing] = useState(false);
  const queryClient = useQueryClient();
  const result = useQuery({
    queryKey: ['fee-configs', type, currency, status, page],
    queryFn: () => listFeeConfigs({ feeType: type, currency: currency || undefined,
      status: status === 'All' ? undefined : status, page, size: 20 }),
    retry: false,
    placeholderData: keepPreviousData,
  });
  const configs = result.isSuccess && !result.isPlaceholderData ? result.data.content : [];
  const selected = configs.find((config) => config.id === selectedId) ?? configs[0];
  const updating = result.isFetching || result.isPlaceholderData;
  const restriction = selected && activationRestriction(selected);
  const canConfirm = !updating && !restriction && selected && selected.id === confirmation?.id
    && selected.version === confirmation.version && selected.status !== 'Active';
  useEffect(() => { if (result.isError) setConfirmation(null); }, [result.isError]);

  /** Apply only a complete three-letter currency code to the paginated service filter. */
  function applyCurrency(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = currencyInput.trim().toUpperCase();
    if (normalized && !/^[A-Z]{3}$/.test(normalized)) {
      setCurrencyError('Enter a three-letter currency code.');
      return;
    }
    setCurrencyError('');
    setCurrencyInput(normalized);
    setCurrency(normalized);
    setPage(0);
    setSelectedId('');
  }

  /** Recheck the current selection and save its unresolved marker before non-idempotent activation. */
  async function confirmActivation() {
    if (!confirmation || !canConfirm || busyRef.current || pending) return;
    const marker: PendingActivation = { id: confirmation.id, type: confirmation.type, currency: confirmation.currency };
    busyRef.current = true;
    setBusy(true);
    setMessage('');
    setSuccess('');
    try {
      // If storage fails, no request is sent: an interrupted write must remain recoverable.
      sessionStorage.setItem(ACTIVATION_KEY, JSON.stringify(marker));
    } catch {
      setMessage('Browser session storage is unavailable. Enable it before activating a fee configuration.');
      setBusy(false);
      busyRef.current = false;
      return;
    }
    try {
      const activated = await activateFeeConfig(confirmation);
      sessionStorage.removeItem(ACTIVATION_KEY);
      setConfirmation(null);
      setSelectedId(activated.id);
      setStatus('All');
      setPage(0);
      setSuccess(`${activated.type} fee v${activated.version} activated for ${activated.currency}. Other fee types and currencies are unchanged.`);
      await queryClient.invalidateQueries({ queryKey: ['fee-configs'] });
    } catch (error) {
      setConfirmation(null);
      if (uncertainFeeWrite(error)) {
        setMessage(error instanceof FeeApiError ? error.message : '');
        // Do not retry: a later activation could already have changed the active configuration.
        setPending(marker);
        setReview(null);
      } else {
        try { sessionStorage.removeItem(ACTIVATION_KEY); }
        catch {
          // Keep recovery blocked if the saved marker cannot be removed reliably.
          setPending(marker);
          setReview(null);
        }
        setMessage(error instanceof Error ? error.message : 'Unable to activate this configuration.');
      }
      await queryClient.invalidateQueries({ queryKey: ['fee-configs'] });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  /** Read every page for the affected type and currency so an operator can reconcile an uncertain activation. */
  async function checkActivation() {
    if (!pending || reviewing) return;
    setReviewing(true);
    setMessage('');
    try {
      const found: FeeConfiguration[] = [];
      let currentPage = 0;
      let totalPages = 1;
      do {
        const response = await listFeeConfigs({ feeType: pending.type, currency: pending.currency, page: currentPage, size: 100 });
        found.push(...response.content);
        totalPages = response.totalPages;
        currentPage += 1;
      } while (currentPage < totalPages);
      setReview({ selected: found.find((config) => config.id === pending.id),
        active: found.filter((config) => config.status === 'Active') });
      await queryClient.invalidateQueries({ queryKey: ['fee-configs'] });
    } catch (error) {
      setReview(null);
      setMessage(error instanceof Error ? error.message : 'Unable to check fee configurations.');
    } finally { setReviewing(false); }
  }

  /** Clear the marker only after the operator reviews a successful current-state lookup. */
  function acknowledgeActivationReview() {
    if (!review) return;
    try {
      sessionStorage.removeItem(ACTIVATION_KEY);
      setPending(null);
      setReview(null);
      setMessage('');
    } catch {
      setMessage('The recovery marker could not be cleared. Check browser session storage and try again.');
    }
  }

  return <Box>
    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={2} sx={{ mb: 2.5 }}>
      <Box>
        <Typography variant="h4" component="h1" sx={{ mb: 0.75 }}>Fee Settings</Typography>
        <Typography color="text.secondary">Manage each fee by currency and review its versions.</Typography>
      </Box>
      <Button component={RouterLink} to="/fees/new" variant="contained" startIcon={<AddRoundedIcon />}
        sx={{ alignSelf: { xs: 'flex-start', sm: 'center' }, whiteSpace: 'nowrap' }}>Create fee</Button>
    </Stack>
    {navigation?.createdFeeId && <Alert severity="success" sx={{ mb: 2.5 }}>Fee draft created.</Alert>}
    {success && <Alert severity="success" sx={{ mb: 2.5 }} onClose={() => setSuccess('')}>{success}</Alert>}
    {message && !pending && <Alert severity="error" sx={{ mb: 2.5 }} onClose={() => setMessage('')}>{message}</Alert>}
    {pending && <Alert severity="warning" sx={{ mb: 2.5 }}>
      <Typography fontWeight={700}>Activation needs review</Typography>
      {message && <Typography sx={{ overflowWrap: 'anywhere' }}>{message}</Typography>}
      <Typography variant="body2" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>
        The result of activating {pending.id} is unknown. Another rule may have changed since the request.
        Check the current configurations before attempting another activation.
      </Typography>
      <Button size="small" onClick={() => void checkActivation()} disabled={reviewing}
        startIcon={reviewing ? <CircularProgress size={16} /> : undefined} sx={{ mt: 1 }}>
        {reviewing ? 'Checking…' : 'Check current configurations'}
      </Button>
      {review && <Box sx={{ mt: 1 }}>
        <Typography variant="body2">Requested configuration: {review.selected?.status ?? 'not found'}.</Typography>
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>Rules marked active: {review.active.length ? review.active.map((config) => config.id).join(', ') : 'none'}.</Typography>
        <Typography variant="body2" sx={{ mt: 1 }}>This is the current state, not proof of who made a change. Confirm the earlier request has finished before proceeding.</Typography>
        <Button size="small" onClick={acknowledgeActivationReview} sx={{ mt: 1 }}>I reviewed the current configurations</Button>
      </Box>}
    </Alert>}

    <RoundingChargeSetting />
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) minmax(300px, 360px)' }, gap: 2.5, alignItems: 'start' }}>
      <Card variant="outlined" component="section" aria-label="Fee configurations" sx={{ p: { xs: 2, md: 2.5 }, minWidth: 0 }}>
        <Tabs value={type} onChange={(_, value: FeeType) => { setType(value); setPage(0); setSelectedId(''); }}
          variant="scrollable" scrollButtons="auto" aria-label="Fee type" sx={{ borderBottom: 1, borderColor: 'divider', mb: 2.5 }}>
          {feeTypes.map((feeType) => <Tab key={feeType} value={feeType} label={feeType === 'Transaction' ? 'Transaction history' : feeType} />)}
        </Tabs>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2.5 }}>
          <Box component="form" onSubmit={applyCurrency} sx={{ display: 'flex', gap: 1, flex: 1 }}>
            <TextField size="small" label={isExchangeFee(type) ? 'Receiving currency' : 'Currency'} value={currencyInput} fullWidth error={Boolean(currencyError)} helperText={currencyError}
              onChange={(event) => { setCurrencyInput(event.target.value.toUpperCase()); setCurrencyError(''); }}
              slotProps={{ htmlInput: { maxLength: 3 } }} />
            <Button type="submit">Apply</Button>
          </Box>
          <FormControl size="small" sx={{ minWidth: { xs: '100%', sm: 150 } }}>
            <InputLabel id="fee-status-filter">Status</InputLabel>
            <Select labelId="fee-status-filter" label="Status" value={status} onChange={(event) => { setStatus(event.target.value as 'All' | FeeStatus); setPage(0); setSelectedId(''); }}>
              <MenuItem value="All">All statuses</MenuItem><MenuItem value="Active">Active</MenuItem>
              <MenuItem value="Draft">Draft</MenuItem><MenuItem value="Inactive">Inactive</MenuItem>
            </Select>
          </FormControl>
        </Stack>
        {result.isError && !result.isFetching && <Alert severity="error" sx={{ mb: 2 }}>
          {result.error.message} <Button size="small" onClick={() => void result.refetch()}>Retry</Button>
        </Alert>}
        {updating && <Box sx={{ mb: 2 }}><LoadingStatus label={result.data ? 'Updating configurations…' : 'Loading configurations…'} /></Box>}
        <Stack spacing={1.5} aria-busy={updating}>
          {configs.map((config) => {
            const isSelected = selected?.id === config.id;
            return <ButtonBase key={config.id} onClick={() => setSelectedId(config.id)} aria-pressed={isSelected}
              aria-label={`View ${config.type} fee for ${config.currency}, ${config.status}, version ${config.version}`} sx={(theme) => ({
                width: '100%', textAlign: 'left', justifyContent: 'flex-start', alignItems: 'stretch', border: '1px solid',
                borderColor: isSelected ? 'primary.main' : 'divider', borderRadius: 2, p: { xs: 1.75, md: 2 },
                bgcolor: isSelected ? (theme.palette.mode === 'dark' ? 'rgba(165,163,255,0.10)' : '#f2f1ff') : 'background.paper',
                '&:focus-visible': { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: 2 },
              })}>
              <Stack direction="row" spacing={1.5} alignItems="flex-start" sx={{ width: '100%', minWidth: 0 }}>
                <Box sx={{ display: 'grid', placeItems: 'center', width: 42, height: 42, flexShrink: 0,
                  borderRadius: 1.5, bgcolor: 'primary.light', color: 'primary.dark' }} aria-hidden="true"><SwapHorizRoundedIcon /></Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography fontWeight={700}>{config.type} fee</Typography>
                      <Typography variant="body2" color="text.secondary">{config.method} · {config.currency}
                        {config.type === 'Transaction' && config.collection ? ` · ${config.collection}` : ''}</Typography>
                    </Box>
                    <FeeStatusChip status={config.status} />
                  </Stack>
                  <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap" sx={{ mt: 1.5 }}>
                    <Box><Typography variant="caption" color="text.secondary">Fee</Typography><Typography variant="body2" fontWeight={700}>{displayValue(config)}</Typography></Box>
                    <Box><Typography variant="caption" color="text.secondary">Effective from</Typography><Typography variant="body2" fontWeight={600}>{displayEffectiveDate(config.effectiveFrom)}</Typography></Box>
                    <Box><Typography variant="caption" color="text.secondary">Version</Typography><Typography variant="body2" fontWeight={600}>v{config.version}</Typography></Box>
                  </Stack>
                </Box>
                <ArrowForwardIosRoundedIcon sx={{ fontSize: 14, color: 'text.secondary', alignSelf: 'center' }} />
              </Stack>
            </ButtonBase>;
          })}
          {result.isSuccess && !updating && configs.length === 0 && <Box sx={{ py: 5, textAlign: 'center' }}>
            <Typography fontWeight={650}>No fee configurations found</Typography>
            <Typography variant="body2" color="text.secondary">Try a different fee type or filter.</Typography>
          </Box>}
        </Stack>
        {result.data && <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 2 }}>
          <Button disabled={updating || page === 0} onClick={() => setPage((current) => current - 1)}>Previous</Button>
          <Typography variant="body2">Page {result.data.number + 1} of {Math.max(1, result.data.totalPages)}</Typography>
          <Button disabled={updating || page + 1 >= result.data.totalPages} onClick={() => setPage((current) => current + 1)}>Next</Button>
        </Stack>}
      </Card>

      <Card variant="outlined" component="aside" aria-label="Selected fee configuration" sx={{ p: { xs: 2, md: 2.5 }, minWidth: 0 }}>
        <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>Selected configuration</Typography>
        {selected ? <>
          <Divider />
          <DetailRow label="Configuration ID" value={selected.id} />
          <DetailRow label="Fee type" value={selected.type} /><DetailRow label="Fee value" value={displayValue(selected)} />
          <DetailRow label={isExchangeFee(selected.type) ? 'Receiving currency' : 'Currency'} value={selected.currency} /><DetailRow label="Method" value={selected.method} />
          {selected.type === 'Transaction' && <><DetailRow label="Collection source" value={selected.collection ?? 'Not configured'} />
            <DetailRow label="Fee currency" value={selected.feeCurrency ?? 'Not configured'} /></>}
          <DetailRow label="Minimum fee" value={selected.minFee != null ? `${selected.minFee} ${feeAmountCurrency(selected)}` : 'Not set'} />
          <DetailRow label="Maximum fee" value={selected.maxFee != null ? `${selected.maxFee} ${feeAmountCurrency(selected)}` : 'Not set'} />
          <DetailRow label="Effective from" value={displayEffectiveDate(selected.effectiveFrom)} />
          <DetailRow label="Effective to" value={selected.effectiveTo ? displayEffectiveDate(selected.effectiveTo) : 'Not set'} />
          <DetailRow label="Version" value={selected.version} />
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ py: 1.2 }}>
            <Typography variant="body2" color="text.secondary">Status</Typography><FeeStatusChip status={selected.status} />
          </Stack>
          {selected.status !== 'Active' && selected.type !== 'Transaction' && <Button variant="contained" fullWidth sx={{ mt: 2 }}
            disabled={Boolean(pending) || updating || busy || !!restriction} onClick={() => setConfirmation(selected)}>Activate configuration</Button>}
          {restriction && <Alert severity="info" sx={{ mt: 2 }}>{restriction}</Alert>}
          {selected.status === 'Active' && !updating && result.isSuccess
            && (selected.type === 'Deposit' || selected.type === 'Withdrawal' || selected.type === 'Transfer')
            && <FundingPreview key={selected.id} config={selected} />}
          {isExchangeFee(selected.type) && <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
            Applies once per settled match to the {selected.type.toLowerCase()}’s gross receipt in {selected.currency}.
          </Typography>}
        </> : <Typography variant="body2" color="text.secondary">Select a configuration to see its details.</Typography>}
      </Card>
    </Box>

    <Dialog open={Boolean(confirmation && result.isSuccess)} onClose={() => { if (!busy) setConfirmation(null); }} fullWidth maxWidth="sm">
      <DialogTitle>Activate fee configuration?</DialogTitle>
      <DialogContent>
        <Typography>Activating {confirmation?.type.toLowerCase()} fee v{confirmation?.version} at {confirmation && displayValue(confirmation)} for {confirmation?.currency} replaces any active rule for this fee type and currency.</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>A future-dated rule cannot replace an existing active rule early. Locked prices remain unchanged.</Typography>
      </DialogContent>
      <DialogActions>
        <Button disabled={busy} onClick={() => setConfirmation(null)}>Cancel</Button>
        <Button variant="contained" disabled={busy || !canConfirm} onClick={() => void confirmActivation()}
          startIcon={busy ? <CircularProgress color="inherit" size={16} /> : undefined}>{busy ? 'Activating…' : 'Activate'}</Button>
      </DialogActions>
    </Dialog>
  </Box>;
}
