import { currencyMetadataQuery } from '../../users-wallets/api/usersApi';
import { displayAmount } from '../../../shared/utils/matchAmount';
import { useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { fullAmountLabel } from '../../../shared/fullAmount';
import WithdrawalForm from './WithdrawalForm';
import { actOnTransfer, getTransfer, isTransferStatus, searchTransfers, transferStatuses, type TransferFilters } from '../api/transfersApi';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Display the safe guidance selected by the Transfer client. */
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : 'Unable to load transfers.'; }

/** Apply a supported status from the URL, otherwise open the unfiltered queue. */
export default function TransfersPage() {
  const [params] = useSearchParams();
  const requestedStatus = params.get('status') ?? '';
  const initialStatus = isTransferStatus(requestedStatus) ? requestedStatus : '';
  return <TransferOperations key={initialStatus} initialStatus={initialStatus} />;
}

/** Review recorded payout and refund amounts and use service-determined action eligibility. */
function TransferOperations({ initialStatus }: { initialStatus: string }) {
  const units = useQuery(currencyMetadataQuery).data?.minorUnits;
  const [userId, setUserId] = useState('');
  const [reference, setReference] = useState('');
  const [status, setStatus] = useState(initialStatus);
  const [filters, setFilters] = useState<TransferFilters>({ page: 0, status: initialStatus || undefined });
  const [selected, setSelected] = useState('');
  const [filterError, setFilterError] = useState('');
  const [actionError, setActionError] = useState('');
  const [action, setAction] = useState<'retry' | 'refund' | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useQuery({ queryKey: ['admin-transfers', filters], queryFn: () => searchTransfers(filters), retry: false });
  const detail = useQuery({ queryKey: ['admin-transfer', selected], queryFn: () => getTransfer(selected), enabled: Boolean(selected), retry: false });
  const item = detail.isSuccess ? detail.data : undefined;
  const canConfirm = !busy && !detail.isFetching && item && (action === 'retry' ? item.retryEligible : item.refundEligible);
  // A failed refresh invalidates the open prompt, even if a later read succeeds.
  useEffect(() => { if (detail.isError) setAction(null); }, [detail.isError]);

  /** Validate filters and reload when the same search is submitted again. */
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const user = userId.trim();
    if (user && !uuid.test(user)) { setFilterError('Enter a valid user ID.'); return; }
    const next = { page: 0, userId: user || undefined, status: status || undefined, transferReference: reference.trim() || undefined };
    setFilterError(''); setSelected(''); setActionError('');
    if (JSON.stringify(filters) === JSON.stringify(next)) void list.refetch(); else setFilters(next);
  }
  /** Open a reason prompt only for the server-authorized operation on the current details. */
  function beginAction(next: 'retry' | 'refund') {
    if (!detail.data || detail.isFetching || detail.isError || busy || (next === 'retry' ? !detail.data.retryEligible : !detail.data.refundEligible)) return;
    setReason(''); setActionError(''); setAction(next);
  }
  /** Require current action eligibility, submit once and refresh without repeating a payout. */
  async function submitAction() {
    if (!action || !item || !canConfirm || !reason.trim() || reason.length > 500) return;
    const id = item.transferId;
    setBusy(true); setActionError(''); setAction(null);
    try { await actOnTransfer(id, action, reason); }
    catch (error) { setActionError(errorMessage(error)); }
    finally { await Promise.all([detail.refetch(), list.refetch()]); setBusy(false); }
  }
  return <Box>
    <Typography variant="h4" component="h1" sx={{ mb: 0.75 }}>Transfers &amp; withdrawals</Typography>
    <Typography color="text.secondary" sx={{ mb: 2.5 }}>Review operations, payout failures and available recovery actions.</Typography>
    <Alert severity="info" sx={{ mb: 2.5 }}>Payout adapters in this environment are simulations. A completed simulation does not mean money was sent to a bank.</Alert>
    {fullAmountLabel && <WithdrawalForm onCreated={id => { setSelected(id); setActionError(''); void list.refetch(); }} />}
    <Card variant="outlined" sx={{ p: 2.5, mb: 2.5 }}>
      <Typography variant="h6" component="h2" sx={{ mb: 1 }}>Find transfers</Typography>
      <Box component="form" onSubmit={search}><Stack direction={{ xs: 'column', lg: 'row' }} gap={1.5}>
        <TextField label="User ID" value={userId} onChange={e => setUserId(e.target.value)} size="small" fullWidth />
        <TextField label="Transfer reference" value={reference} onChange={e => setReference(e.target.value)} size="small" fullWidth />
        <TextField select label="Status" value={status} onChange={e => setStatus(e.target.value)} size="small" sx={{ minWidth: 175 }}><MenuItem value="">All statuses</MenuItem>{transferStatuses.map(s => <MenuItem key={s} value={s}>{s}</MenuItem>)}</TextField>
        <Button type="submit" variant="contained" sx={{ alignSelf: 'flex-start' }}>Search</Button>
      </Stack>{filterError && <Alert severity="error" sx={{ mt: 1 }}>{filterError}</Alert>}</Box>
    </Card>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', xl: 'minmax(0,1fr) 420px' }, gap: 2.5, alignItems: 'start' }}>
      <Card variant="outlined" sx={{ minWidth: 0 }}><Box sx={{ p: 2.5 }}><Typography variant="h6" component="h2">Operations</Typography>
        {list.isFetching && <LoadingStatus label="Loading transfers…" />}
        {list.isError && <Alert severity="error">{errorMessage(list.error)} <Button onClick={() => void list.refetch()}>Retry</Button></Alert>}
        {list.isSuccess && <Typography variant="body2" color="text.secondary">{list.data.totalElements} operations found</Typography>}</Box>
        {list.isSuccess && <>{list.data.content.length === 0 ? <Typography sx={{ px: 2.5, pb: 2.5 }} color="text.secondary">No operations match these filters.</Typography> :
          <TableContainer><Table aria-label="Transfer operations" sx={{ minWidth: 750 }}><TableHead><TableRow><TableCell>Reference</TableCell><TableCell>Type</TableCell><TableCell>Amount</TableCell><TableCell>Status</TableCell><TableCell>Created</TableCell><TableCell align="right">Action</TableCell></TableRow></TableHead>
            <TableBody>{list.data.content.map(row => <TableRow key={row.transferId} selected={selected === row.transferId}><TableCell>{row.transferReference}</TableCell><TableCell>{row.transferType.replaceAll('_', ' ')}</TableCell><TableCell>{displayAmount(row.amount, units?.[row.currency])} {row.currency}</TableCell><TableCell><Chip size="small" variant="outlined" label={row.status} /></TableCell><TableCell>{new Date(row.createdAt).toLocaleString()}</TableCell><TableCell align="right"><Button onClick={() => { setSelected(row.transferId); setActionError(''); }}>View</Button></TableCell></TableRow>)}</TableBody>
          </Table></TableContainer>}
          <Stack direction="row" alignItems="center" spacing={1} sx={{ p: 2 }}><Button disabled={list.data.first || list.isFetching} onClick={() => { setSelected(''); setFilters({ ...filters, page: filters.page - 1 }); }}>Previous</Button><Typography variant="body2">Page {list.data.page + 1} of {Math.max(list.data.totalPages, 1)}</Typography><Button disabled={list.data.last || list.isFetching} onClick={() => { setSelected(''); setFilters({ ...filters, page: filters.page + 1 }); }}>Next</Button></Stack></>}
      </Card>
      <Card variant="outlined" sx={{ p: 2.5, minWidth: 0 }}><Typography variant="h6" component="h2">Operation details</Typography>
        {!selected && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Select a transfer to inspect it.</Typography>}
        {detail.isFetching && <LoadingStatus label="Loading transfer…" />}
        {detail.isError && <Alert severity="error" sx={{ mt: 1 }}>{errorMessage(detail.error)} <Button onClick={() => void detail.refetch()}>Retry</Button></Alert>}
        {actionError && <Alert severity="warning" sx={{ mt: 1 }}>{actionError}</Alert>}
        {item && <Stack spacing={1} sx={{ mt: 1, overflowWrap: 'anywhere' }}>
          <Typography fontWeight={700}>{item.transferReference}</Typography><Typography variant="body2">ID: {item.transferId}</Typography><Typography variant="body2">User: {item.userId}</Typography>
          <Typography variant="body2">Type: {item.transferType.replaceAll('_', ' ')} · Status: {item.status}</Typography>
          <Typography variant="body2">Total Wallet debit · {displayAmount(item.totalDebitAmount, units?.[item.currency])} {item.currency}
            {!item.walletDebitReference && ' (unconfirmed)'}</Typography>
          <Typography variant="body2">{item.pricing ? 'Included fee' : 'Recorded fee'} · {displayAmount(item.fee, units?.[item.currency])} {item.currency}</Typography>
          <Typography variant="body2">Net payout instruction · {displayAmount(item.pricing?.payoutAmount ?? item.amount, units?.[item.currency])} {item.currency}</Typography>
          <Typography variant="body2">Payout: {item.payoutMethod.replaceAll('_', ' ')} · {item.payoutMode}</Typography>
          {item.providerReference && <Typography variant="body2">Provider reference: {item.providerReference}</Typography>}
          {!item.refunded && !item.refundPending && item.walletDebitReference
            && (item.status === 'PENDING' || item.status === 'PROCESSING') &&
            <Alert severity="info">Payout unconfirmed. Check the provider outcome before taking further action.</Alert>}
          {!actionError && !item.refunded && !item.refundPending && item.status === 'FAILED'
            && <Alert severity="warning">The transfer failed. Check its current status and available actions before continuing.</Alert>}
          {item.refundPending && <Alert severity="warning">Refund pending. Refresh the status to check for Wallet confirmation.</Alert>}
          {item.refunded && <Alert severity="success">
            Full refund confirmed · {displayAmount(item.totalDebitAmount, units?.[item.currency])} {item.currency} including the fee.
            {item.walletRefundReference && <Typography variant="body2">Reference {item.walletRefundReference}</Typography>}
          </Alert>}
          {!item.retryEligible && item.retryUnavailableReason && <Typography variant="caption" color="text.secondary">Retry: {item.retryUnavailableReason}</Typography>}
          {!item.refundEligible && item.refundUnavailableReason && <Typography variant="caption" color="text.secondary">Refund: {item.refundUnavailableReason}</Typography>}
          <Stack direction="row" flexWrap="wrap" gap={1}><Button disabled={busy || detail.isFetching} onClick={() => void detail.refetch()}>Refresh</Button>
            <Button variant="outlined" disabled={busy || detail.isFetching || detail.isError || !item.retryEligible} onClick={() => beginAction('retry')}>Retry payout</Button>
            <Button variant="outlined" disabled={busy || detail.isFetching || detail.isError || !item.refundEligible} onClick={() => beginAction('refund')}>{item.refundPending ? 'Resume refund' : 'Refund'}</Button>
          </Stack>
        </Stack>}
      </Card>
    </Box>
    <Dialog open={action !== null && Boolean(item)} onClose={() => { if (!busy) setAction(null); }} fullWidth maxWidth="sm"><DialogTitle>{action === 'retry' ? 'Retry payout' : 'Refund transfer'}</DialogTitle><DialogContent>
      <Typography variant="body2" sx={{ mb: 2 }}>Confirm this action for {item?.transferReference}. Eligibility is checked again by the service.</Typography>
      {item && <Typography sx={{ mb: 2 }}>
        {action === 'retry' ? 'Payout amount' : 'Refund including fees'}{' '}
        {displayAmount(action === 'retry' ? item.pricing?.payoutAmount ?? item.amount : item.totalDebitAmount, units?.[item.currency])} {item.currency}
      </Typography>}
      {action === 'retry' && <Alert severity="info" sx={{ mb: 2 }}>Payout processing is simulated in this environment.</Alert>}
      <TextField autoFocus fullWidth multiline minRows={2} label="Reason" value={reason} onChange={e => setReason(e.target.value)} helperText={`${reason.length}/500`} slotProps={{ htmlInput: { maxLength: 500 } }} />
      <Typography variant="caption" color="text.secondary">Reasons are not yet retained as a durable audit record.</Typography>
    </DialogContent><DialogActions><Button onClick={() => setAction(null)}>Cancel</Button><Button variant="contained" disabled={!reason.trim() || reason.length > 500 || !canConfirm} onClick={() => void submitAction()}>Confirm {action === 'retry' ? 'retry' : 'refund'}</Button></DialogActions></Dialog>
  </Box>;
}
