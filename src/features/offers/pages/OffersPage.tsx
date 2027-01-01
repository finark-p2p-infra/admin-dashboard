import { useRef, useState, type FormEvent } from 'react';
import { useExchangePermission, useExchangeRead } from '../../exchanges/ExchangeAccess';
import { rehearsal } from '../../exchanges/api/exchangeRead';
import { useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import ArrowForwardRoundedIcon from '@mui/icons-material/ArrowForwardRounded';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import {
  Alert, Avatar, Box, Button, Card, Checkbox, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, FormControl, FormControlLabel, FormGroup, InputLabel, MenuItem, Select, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { OfferApiError, cancelOffer, listOffers, uncertainOutcome } from '../api/offersApi';
import type { Offer, OfferStatus } from '../api/offersApi';
import OfferCapacitySummary from '../components/OfferCapacitySummary';
import OfferMatchHistoryDialog from '../components/OfferMatchHistoryDialog';
import OfferRecoveryPanel from '../components/OfferRecoveryPanel';

const statuses: OfferStatus[] = ['OPEN', 'PARTIALLY_FILLED', 'FULLY_FILLED', 'EXPIRED', 'CANCELLED'];
const statusLabels: Record<OfferStatus, string> = {
  OPEN: 'Open', PARTIALLY_FILLED: 'Partially claimed', FULLY_FILLED: 'Fully claimed', EXPIRED: 'Expired', CANCELLED: 'Cancelled',
};
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const pendingKey = 'p2p-admin.pending-offer-cancellation';
interface PendingCancellation { offerId: string; userId: string; key: string; reason: string }
type RecoveryState = { pending: PendingCancellation | null; unavailable: boolean };

/** Restore the exact cancellation request; corrupt or unavailable storage blocks further writes. */
function readPendingCancellation(): RecoveryState {
  try {
    const raw = sessionStorage.getItem(pendingKey);
    if (!raw) return { pending: null, unavailable: false };
    const item = JSON.parse(raw) as PendingCancellation;
    if (!item || !uuidPattern.test(item.offerId) || !uuidPattern.test(item.userId)
      || typeof item.key !== 'string' || !item.key || typeof item.reason !== 'string' || !item.reason.trim()) {
      return { pending: null, unavailable: true };
    }
    return { pending: item, unavailable: false };
  } catch { return { pending: null, unavailable: true }; }
}

/** Display an API timestamp in the operator's local timezone. */
function displayDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

/** Label capacity claims without implying that all claimed funds have settled. */
function OfferStatusChip({ status }: { status: OfferStatus }) {
  const color = status === 'OPEN' ? 'success' : status === 'PARTIALLY_FILLED' ? 'warning' : status === 'FULLY_FILLED' ? 'primary' : 'default';
  return <Chip size="small" label={statusLabels[status]} color={color} variant={status === 'EXPIRED' || status === 'CANCELLED' ? 'outlined' : 'filled'} sx={{ fontWeight: 650, whiteSpace: 'nowrap' }} />;
}

/** Show a field in the selected offer panel without rounding financial amounts. */
function Detail({ label, value }: { label: string; value: string }) {
  return <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={2} sx={{ py: 0.85 }}>
    <Typography variant="body2" color="text.secondary">{label}</Typography>
    <Typography variant="body2" fontWeight={650} textAlign="right" sx={{ overflowWrap: 'anywhere' }}>{value}</Typography>
  </Stack>;
}

/** Show the permitted offer list and independent capacity panel. Rehearsal alone owns pending commands. */
export default function OffersPage() {
  const location = useLocation();
  const showCapacity = useExchangePermission('capacity');
  const navigation = (rehearsal ? location.state : null) as { createdOfferId?: string; createdUserId?: string } | null;
  const [storage, setStorage] = useState<RecoveryState>(rehearsal ? readPendingCancellation : { pending: null, unavailable: false });
  const [userInput, setUserInput] = useState(navigation?.createdUserId ?? '');
  const [userId, setUserId] = useState(navigation?.createdUserId ?? '');
  const [userError, setUserError] = useState('');
  const [status, setStatus] = useState<'All' | OfferStatus>('All');
  const [exclusions, setExclusions] = useState({ excludeCancelled: false, excludeExpired: false });
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState(navigation?.createdOfferId ?? '');
  const [matchHistoryOffer, setMatchHistoryOffer] = useState<Offer | null>(null);
  const [confirmation, setConfirmation] = useState<Offer | null>(null);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [success, setSuccess] = useState('');
  const [checked, setChecked] = useState<Offer | null>(null);
  const [checkedMissing, setCheckedMissing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const queryClient = useQueryClient();
  const result = useExchangeRead('offers', ['offers', status, userId, exclusions, page], signal =>
    listOffers({ status: status === 'All' ? undefined : status, userId: userId || undefined, ...exclusions, page, size: 20 }, signal));
  const offers = result.isSuccess ? result.data.content : [];
  const selected = offers.find((offer) => offer.offerId === selectedId) ?? offers[0];
  const updating = result.isFetching;
  const pending = storage.pending;
  const confirmationIsCurrent = confirmation && selected?.offerId === confirmation.offerId
    && (selected.status === 'OPEN' || selected.status === 'PARTIALLY_FILLED') && !updating && !result.isError;

  /** Apply a complete user UUID as a server-side filter. */
  function applyUserFilter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const next = userInput.trim();
    if (next && !uuidPattern.test(next)) { setUserError('Enter a valid user ID.'); return; }
    setUserError(''); setUserInput(next); setUserId(next); setPage(0); setSelectedId('');
  }

  /** Restart pagination when either exclusion changes, without overriding the other filters. */
  function changeExclusion(field: keyof typeof exclusions, checked: boolean) {
    setExclusions(current => ({ ...current, [field]: checked }));
    setPage(0);
    setSelectedId('');
  }

  /** Submit the exact cancellation request. Eligible funds require a separate recovery. */
  async function sendCancellation(request: PendingCancellation) {
    if (busyRef.current || storage.unavailable) return;
    const wasPending = storage.pending?.offerId === request.offerId;
    busyRef.current = true; setBusy(true); setMessage(''); setSuccess(''); setChecked(null); setCheckedMissing(false);
    try {
      // Preserve the original request if the service closes the offer before a response arrives.
      sessionStorage.setItem(pendingKey, JSON.stringify(request));
      setStorage({ pending: request, unavailable: false });
    } catch {
      setStorage({ pending: null, unavailable: true });
      setMessage('Browser session storage is unavailable. No cancellation was sent.');
      busyRef.current = false; setBusy(false); return;
    }
    try {
      await cancelOffer(request.offerId, request.key, request.reason);
      try {
        sessionStorage.removeItem(pendingKey);
        setStorage({ pending: null, unavailable: false });
      } catch { setStorage({ pending: null, unavailable: true }); }
      setConfirmation(null); setReason('');
      setSuccess('Offer cancelled. To return eligible funds, include cancelled offers and open Fund recovery in the offer details.');
    } catch (error) {
      setConfirmation(null);
      // Any uncertain response retains the exact original request; never create a fresh retry key.
      if (wasPending || uncertainOutcome(error)) {
        setStorage({ pending: request, unavailable: false });
        setMessage(error instanceof OfferApiError ? error.message : 'Check the current offer status before taking further action.');
      } else {
        try { sessionStorage.removeItem(pendingKey); setStorage({ pending: null, unavailable: false }); }
        catch { setStorage({ pending: request, unavailable: false }); }
        setMessage(error instanceof Error ? error.message : 'Unable to cancel this offer.');
      }
    } finally {
      void queryClient.invalidateQueries({ queryKey: ['offers'] });
      busyRef.current = false; setBusy(false);
    }
  }

  /** Require the current offer and review reason before generating a cancellation key. */
  function confirmCancellation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmation || !confirmationIsCurrent || pending || storage.unavailable || busyRef.current || !reason.trim() || reason.trim().length > 500) return;
    try {
      void sendCancellation({ offerId: confirmation.offerId, userId: confirmation.userId, key: crypto.randomUUID(), reason: reason.trim() });
    } catch { setMessage('Unable to generate a cancellation request ID. No request was sent.'); }
  }

  /** Fetch the affected user's offers to locate the request after an uncertain cancellation. */
  async function checkCancellation() {
    if (!pending || checking || busy) return;
    setChecking(true); setChecked(null); setCheckedMissing(false); setMessage('');
    try {
      let currentPage = 0;
      let totalPages = 1;
      let found: Offer | undefined;
      do {
        const response = await listOffers({ userId: pending.userId, page: currentPage, size: 100 });
        found = response.content.find((offer) => offer.offerId === pending.offerId);
        totalPages = response.totalPages;
        currentPage += 1;
      } while (!found && currentPage < totalPages);
      // Offset pagination can change under concurrent writes; absence is not proof of failure.
      if (found) setChecked(found); else setCheckedMissing(true);
      void queryClient.invalidateQueries({ queryKey: ['offers'] });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Unable to check the offer.');
    } finally { setChecking(false); }
  }

  /** Clear an uncertain request only after the operator has reviewed a current terminal status. */
  function acknowledgeReview() {
    if (!checked || checked.status === 'OPEN' || checked.status === 'PARTIALLY_FILLED') return;
    try {
      sessionStorage.removeItem(pendingKey); setStorage({ pending: null, unavailable: false }); setChecked(null); setMessage('');
    } catch { setMessage('The recovery marker could not be cleared. Check browser session storage and try again.'); }
  }

  return <Box>
    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={2} sx={{ mb: 2.5 }}>
      <Box><Typography variant="h4" component="h1" sx={{ mb: 0.75 }}>Offers</Typography>
        <Typography color="text.secondary">Claimed amounts include both settled and pending exchanges.</Typography></Box>
      {rehearsal && <Stack direction="row" spacing={1} sx={{ alignSelf: { xs: 'flex-start', sm: 'center' } }}>
        <Button component={RouterLink} to="/offers/discover" variant="outlined">Find offers</Button>
        <Button component={RouterLink} to="/offers/new" variant="contained" startIcon={<AddRoundedIcon />}>Create offer</Button>
      </Stack>}
    </Stack>
    {rehearsal && <>
    {navigation?.createdOfferId && <Alert severity="success" sx={{ mb: 2.5 }}>Offer created. Its current status may have changed since creation.</Alert>}
    {success && <Alert severity="success" sx={{ mb: 2.5 }} onClose={() => setSuccess('')}>{success}</Alert>}
    {message && !pending && <Alert severity="error" sx={{ mb: 2.5 }} onClose={() => setMessage('')}>{message}</Alert>}
    {storage.unavailable && <Alert severity="error" sx={{ mb: 2.5 }}>Cancellation is unavailable because the recovery record could not be read or saved. Check session storage before proceeding.</Alert>}
    {pending && <Alert severity="warning" sx={{ mb: 2.5 }}>
      <Typography fontWeight={700}>Cancellation needs review</Typography>
      {message && <Typography sx={{ overflowWrap: 'anywhere' }}>{message}</Typography>}
      <Typography variant="body2" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>The result of cancelling offer {pending.offerId} is unknown. The original reason and request ID are retained in this tab. Check the current status before another cancellation.</Typography>
      <Typography variant="body2" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>Reason: {pending.reason}</Typography>
      <Button size="small" onClick={() => void checkCancellation()} disabled={checking || busy} startIcon={checking ? <CircularProgress size={16} /> : undefined} sx={{ mt: 1 }}>{checking ? 'Checking…' : 'Check offer status'}</Button>
      {checkedMissing && <Typography variant="body2">The offer was not found in the returned pages. This does not establish the outcome; check again before proceeding.</Typography>}
      {checked && <Box sx={{ mt: 1 }}>
        <Typography variant="body2">Current status: {statusLabels[checked.status]}. Unclaimed amount: {checked.remainingAmount} {checked.fromCurrency}.</Typography>
        <Typography variant="body2" sx={{ mt: 0.5 }}>Check the wallet ledger separately to confirm any fund movement.</Typography>
        {(checked.status === 'OPEN' || checked.status === 'PARTIALLY_FILLED') ? <Button size="small" disabled={busy} onClick={() => void sendCancellation(pending)} sx={{ mt: 1 }}>Retry original request</Button>
          : <Button size="small" onClick={acknowledgeReview} disabled={busy} sx={{ mt: 1 }}>I reviewed the current status</Button>}
      </Box>}
    </Alert>}
    </>}

    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', xl: 'minmax(0, 1fr) 360px' }, gap: 2.5, alignItems: 'start' }}>
      <Card component="section" aria-label="Offer list" variant="outlined" sx={{ minWidth: 0 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ sm: 'center' }} sx={{ p: 2.5 }}>
          <Box><Typography variant="h6" component="h2">All offers</Typography><Typography variant="body2" color="text.secondary">Select an offer to inspect its details.</Typography></Box>
          {result.isSuccess && <Chip label={`${result.data.totalElements} found`} size="small" variant="outlined" />}
        </Stack>
        <Divider />
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ p: 2.5, pb: 0 }}>
          <Box component="form" onSubmit={applyUserFilter} sx={{ display: 'flex', gap: 1, flex: 1 }}>
            <TextField size="small" fullWidth label="User ID" value={userInput} error={Boolean(userError)} helperText={userError || 'Filter by exact user ID'} onChange={(event) => { setUserInput(event.target.value); setUserError(''); }} />
            <Button type="submit">Apply</Button>
          </Box>
          <FormControl size="small" sx={{ minWidth: { md: 190 } }}><InputLabel id="offer-status-filter">Status</InputLabel>
            <Select labelId="offer-status-filter" label="Status" value={status} onChange={(event) => { setStatus(event.target.value as 'All' | OfferStatus); setPage(0); setSelectedId(''); }}>
              <MenuItem value="All">All statuses</MenuItem>{statuses.map((item) => <MenuItem key={item} value={item}>{statusLabels[item]}</MenuItem>)}
            </Select></FormControl>
        </Stack>
        <FormGroup row role="group" aria-label="Offer exclusions" sx={{ px: 2.5, py: 1 }}>
          <FormControlLabel label="Exclude cancelled" control={<Checkbox checked={exclusions.excludeCancelled}
            onChange={(_, checked) => changeExclusion('excludeCancelled', checked)} />} />
          <FormControlLabel label="Exclude expired" control={<Checkbox checked={exclusions.excludeExpired}
            onChange={(_, checked) => changeExclusion('excludeExpired', checked)} />} />
        </FormGroup>
        {result.isError && !result.isFetching && <Alert severity="error" sx={{ mx: 2.5, mb: 2 }}>Unable to load offers. {result.error instanceof Error ? result.error.message : ''} <Button size="small" onClick={() => void result.refetch()}>Retry</Button></Alert>}
        {updating && <Box sx={{ px: 2.5, pb: 2 }}><LoadingStatus label={result.data ? 'Updating offers…' : 'Loading offers…'} /></Box>}
        <TableContainer><Table aria-label="Offers" sx={{ minWidth: 780 }} aria-busy={updating}>
          <TableHead><TableRow sx={(theme) => ({ bgcolor: theme.palette.mode === 'dark' ? '#252f42' : '#f8f9fc' })}>
            <TableCell>Offer / user ID</TableCell><TableCell>Exchange</TableCell><TableCell>Claimed</TableCell><TableCell>Status</TableCell><TableCell>Created</TableCell><TableCell align="right">Action</TableCell>
          </TableRow></TableHead>
          <TableBody>{offers.map((offer) => <TableRow key={offer.offerId} hover selected={selected?.offerId === offer.offerId} tabIndex={0} aria-label={`Select offer ${offer.offerId}`} aria-selected={selected?.offerId === offer.offerId}
            onClick={() => setSelectedId(offer.offerId)} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); setSelectedId(offer.offerId); } }}
            sx={(theme) => ({ cursor: 'pointer', '&:focus-visible': { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: '-2px' } })}>
            <TableCell><Typography variant="body2" fontWeight={700} sx={{ overflowWrap: 'anywhere' }}>{offer.offerId}</Typography><Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{offer.userId}</Typography></TableCell>
            <TableCell><Typography variant="body2" fontWeight={700} sx={{ whiteSpace: 'nowrap' }}>{offer.totalAmount} {offer.fromCurrency}</Typography><Typography variant="caption" color="text.secondary">to {offer.toCurrency}</Typography></TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{offer.filledAmount} {offer.fromCurrency}</TableCell><TableCell><OfferStatusChip status={offer.status} /></TableCell><TableCell sx={{ whiteSpace: 'nowrap' }}>{displayDate(offer.createdAt)}</TableCell>
            <TableCell align="right"><Button size="small" aria-label={`View offer ${offer.offerId}`} onClick={(event) => { event.stopPropagation(); setSelectedId(offer.offerId); }}>View</Button></TableCell>
          </TableRow>)}
          {result.isSuccess && !updating && !offers.length && <TableRow><TableCell colSpan={6} align="center" sx={{ py: 5 }}><Typography fontWeight={650}>No offers found</Typography><Typography variant="body2" color="text.secondary">Try a different filter.</Typography></TableCell></TableRow>}
          </TableBody></Table></TableContainer>
        {result.isSuccess && <Stack direction="row" alignItems="center" spacing={1} sx={{ p: 2.5 }}><Button disabled={updating || page === 0} onClick={() => setPage((current) => current - 1)}>Previous</Button>
          <Typography variant="body2">Page {result.data.page + 1} of {Math.max(1, result.data.totalPages)}</Typography>
          <Button disabled={updating || page + 1 >= result.data.totalPages} onClick={() => setPage((current) => current + 1)}>Next</Button></Stack>}
      </Card>
      <Card component="aside" aria-label="Selected offer details" variant="outlined" sx={{ p: 2.5, minWidth: 0 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}><Typography variant="h6" component="h2">Offer details</Typography>{selected && <OfferStatusChip status={selected.status} />}</Stack>
        {selected ? <>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ my: 2.5 }}><Avatar sx={{ bgcolor: 'primary.light', color: 'primary.dark' }}><SwapHorizRoundedIcon /></Avatar>
            <Box><Typography fontWeight={700}>{selected.fromCurrency} <ArrowForwardRoundedIcon sx={{ fontSize: 16, verticalAlign: 'middle' }} /> {selected.toCurrency}</Typography><Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{selected.offerId}</Typography></Box></Stack>
          <Box sx={{ p: 2, bgcolor: 'action.hover', borderRadius: 2, mb: 2 }}><Typography variant="caption" color="text.secondary">Offer amount</Typography><Typography variant="h6">{selected.totalAmount} {selected.fromCurrency}</Typography>
            {selected.expectedReceiveAmount != null && <Typography variant="body2" color="text.secondary">Expected {selected.expectedReceiveAmount} {selected.toCurrency} before fees</Typography>}</Box>
          {showCapacity && <OfferCapacitySummary offer={selected} />}
          <Divider sx={{ my: 2 }} /><Detail label="Offer ID" value={selected.offerId} /><Detail label="User ID" value={selected.userId} /><Detail label="Rate" value={`1 ${selected.fromCurrency} = ${selected.rate} ${selected.toCurrency}`} />
          <Detail label="Minimum match" value={selected.minMatchAmount == null ? 'Not set' : `${selected.minMatchAmount} ${selected.fromCurrency}`} /><Detail label="Maximum match" value={selected.maxMatchAmount == null ? 'Not set' : `${selected.maxMatchAmount} ${selected.fromCurrency}`} />
          <Detail label="Created" value={displayDate(selected.createdAt)} /><Detail label="Expiry" value={selected.expiresAt === null ? 'No expiry' : displayDate(selected.expiresAt)} />
          {rehearsal && (selected.status === 'OPEN' || selected.status === 'PARTIALLY_FILLED') && <Button fullWidth variant="outlined" sx={{ mt: 2 }} disabled={Boolean(pending) || storage.unavailable || updating || result.isError || busy}
            onClick={() => { setReason(''); setConfirmation(selected); }}>Cancel offer</Button>}
          {showCapacity && <Button fullWidth variant="outlined" sx={{ mt: 1 }} disabled={updating}
            onClick={() => setMatchHistoryOffer(selected)}>View match history</Button>}
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>Fee amounts are calculated separately for each participant when the offer is matched.</Typography>
          {rehearsal && result.isSuccess && (selected.status === 'CANCELLED' || selected.status === 'EXPIRED')
            && <OfferRecoveryPanel key={selected.offerId} offer={selected} />}
        </> : <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>Select an offer to see its details.</Typography>}
      </Card>
    </Box>
    {showCapacity && result.isSuccess && matchHistoryOffer && <OfferMatchHistoryDialog key={matchHistoryOffer.offerId}
      offer={offers.find((offer) => offer.offerId === matchHistoryOffer.offerId) ?? matchHistoryOffer} formatDate={displayDate}
      onClose={() => setMatchHistoryOffer(null)} />}
    {rehearsal && <Dialog open={Boolean(confirmation)} onClose={() => { if (!busy) setConfirmation(null); }} fullWidth maxWidth="sm" aria-labelledby="cancel-offer-title">
      <Box component="form" onSubmit={confirmCancellation}><DialogTitle id="cancel-offer-title">Cancel offer?</DialogTitle><DialogContent>
        <Typography sx={{ mb: 2 }}>Cancellation stops new matches for offer {confirmation?.offerId}. Funds stay reserved until you or the owner recover eligible funds separately.</Typography>
        {confirmation && !updating && !confirmationIsCurrent && <Alert severity="warning" sx={{ mb: 2 }}>Close this dialog and review the current offer status.</Alert>}
        <TextField label="Reason" value={reason} onChange={(event) => setReason(event.target.value)} fullWidth required multiline minRows={2}
          helperText={`${reason.length}/500 characters`} slotProps={{ htmlInput: { maxLength: 500 } }} />
      </DialogContent><DialogActions><Button disabled={busy} onClick={() => setConfirmation(null)}>Back</Button><Button variant="contained" type="submit" disabled={!confirmationIsCurrent || busy || !reason.trim()} startIcon={busy ? <CircularProgress size={16} color="inherit" /> : undefined}>{busy ? 'Cancelling…' : 'Cancel offer'}</Button></DialogActions></Box>
    </Dialog>}
  </Box>;
}
