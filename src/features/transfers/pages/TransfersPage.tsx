import { currencyMetadataQuery } from '../../users-wallets/api/usersApi';
import { displayAmount } from '../../../shared/utils/matchAmount';
import { useEffect, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { fullAmountLabel } from '../../../shared/fullAmount';
import WithdrawalForm from './WithdrawalForm';
import PayoutHistory, { PayoutSummary, payoutLabel } from '../components/PayoutDetails';
import { checkPayout, getTransfer, isTransferStatus, refundTransfer, searchTransfers, transferStatuses, type TransferFilters } from '../api/transfersApi';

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

/** Inspect stored evidence and allow explicit status enquiries and refunds only when Transfer permits them. */
function TransferOperations({ initialStatus }: { initialStatus: string }) {
  const client = useQueryClient();
  const units = useQuery(currencyMetadataQuery).data?.minorUnits;
  const [userId, setUserId] = useState('');
  const [reference, setReference] = useState('');
  const [status, setStatus] = useState(initialStatus);
  const [filters, setFilters] = useState<TransferFilters>({ page: 0, status: initialStatus || undefined });
  const [selected, setSelected] = useState('');
  const [filterError, setFilterError] = useState('');
  const [feedback, setFeedback] = useState<{ id: string; message: string; error?: boolean }>();
  const [refundFor, setRefundFor] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useQuery({ queryKey: ['admin-transfers', filters], queryFn: () => searchTransfers(filters), retry: false });
  const detail = useQuery({ queryKey: ['admin-transfer', selected], queryFn: () => getTransfer(selected), enabled: Boolean(selected), retry: false });
  const item = detail.isSuccess ? detail.data : undefined;
  const actionsDisabled = busy || detail.isFetching;
  const canRefund = !actionsDisabled && item?.refundEligible;
  const canCheck = !actionsDisabled && item?.payout?.canCheckStatus;
  // A failed refresh invalidates the open prompt, even if a later read succeeds.
  useEffect(() => { if (detail.isError) setRefundFor(''); }, [detail.isError]);

  /** Validate filters and reload when the same search is submitted again. */
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const user = userId.trim();
    if (user && !uuid.test(user)) { setFilterError('Enter a valid user ID.'); return; }
    const next = { page: 0, userId: user || undefined, status: status || undefined, transferReference: reference.trim() || undefined };
    setFilterError(''); setSelected(''); setFeedback(undefined);
    if (JSON.stringify(filters) === JSON.stringify(next)) void list.refetch(); else setFilters(next);
  }
  /** Tie the confirmation prompt to the selected transfer so a changed selection cannot redirect a refund. */
  function beginRefund() {
    if (!item || !canRefund) return;
    setReason(''); setFeedback(undefined); setRefundFor(item.transferId);
  }
  /** Invalidate only reads after an explicit enquiry or refund, including a lost or malformed reply. */
  async function refreshAfterAction(id: string) {
    await Promise.all([
      client.invalidateQueries({ queryKey: ['admin-transfer', id] }),
      client.invalidateQueries({ queryKey: ['admin-transfers'] }),
      client.invalidateQueries({ queryKey: ['transfer-payout-history', id] }),
      client.invalidateQueries({ queryKey: ['withdrawal-wallets'] }),
    ]);
    setBusy(false);
  }
  /** Never poll or resubmit. Transfer resolves the stored payout under its original operation ID. */
  async function checkStatus() {
    if (!item || !canCheck) return;
    setBusy(true); setFeedback(undefined);
    try {
      const updated = await checkPayout(item);
      client.setQueryData(['admin-transfer', item.transferId], updated);
      setFeedback({ id: item.transferId, message: 'Payout checked. Review the latest recorded evidence below.' });
    } catch (error) {
      setFeedback({ id: item.transferId, error: true, message: errorMessage(error) });
    } finally {
      await refreshAfterAction(item.transferId);
    }
  }
  /** Request a refund once and reload both views, even when the result is uncertain. */
  async function submitRefund() {
    if (!item || refundFor !== item.transferId || !canRefund || !reason.trim() || reason.length > 500) return;
    setBusy(true); setFeedback(undefined); setRefundFor('');
    try { await refundTransfer(refundFor, reason); }
    catch (error) { setFeedback({ id: refundFor, error: true, message: errorMessage(error) }); }
    finally { await refreshAfterAction(refundFor); }
  }
  return <Box>
    <Typography variant="h4" component="h1" sx={{ mb: 0.75 }}>Transfers &amp; withdrawals</Typography>
    <Typography color="text.secondary" sx={{ mb: 2.5 }}>Inspect payouts and Wallet activity, check unresolved payments and review refunds.</Typography>
    <Alert severity="info" sx={{ mb: 2.5 }}>Payout adapters in this environment are simulations. A completed simulation does not mean money was sent to a bank.</Alert>
    {fullAmountLabel && <WithdrawalForm onCreated={id => { setSelected(id); setFeedback(undefined); void list.refetch(); }} />}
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
        {list.isError && <Alert severity="error">{errorMessage(list.error)} <Button onClick={() => void list.refetch()}>Refresh list</Button></Alert>}
        {list.isSuccess && <Typography variant="body2" color="text.secondary">{list.data.totalElements} operations found</Typography>}</Box>
        {list.isSuccess && <>{list.data.content.length === 0 ? <Typography sx={{ px: 2.5, pb: 2.5 }} color="text.secondary">No operations match these filters.</Typography> :
          <TableContainer><Table aria-label="Transfer operations" sx={{ minWidth: 750 }}><TableHead><TableRow><TableCell>Reference</TableCell><TableCell>Type</TableCell><TableCell>Amount</TableCell><TableCell>Transfer</TableCell><TableCell>Payout</TableCell><TableCell>Created</TableCell><TableCell align="right">Action</TableCell></TableRow></TableHead>
            <TableBody>{list.data.content.map(row => <TableRow key={row.transferId} selected={selected === row.transferId}><TableCell>{row.transferReference}</TableCell><TableCell>{row.transferType.replaceAll('_', ' ')}</TableCell><TableCell>{displayAmount(row.amount, units?.[row.currency])} {row.currency}</TableCell><TableCell><Chip size="small" variant="outlined" label={row.status} /></TableCell><TableCell>{payoutLabel(row)}</TableCell><TableCell>{new Date(row.createdAt).toLocaleString()}</TableCell><TableCell align="right"><Button onClick={() => { setSelected(row.transferId); setFeedback(undefined); }} aria-label={'View transaction details for ' + row.transferReference}>View details</Button></TableCell></TableRow>)}</TableBody>
          </Table></TableContainer>}
          <Stack direction="row" alignItems="center" spacing={1} sx={{ p: 2 }}><Button disabled={list.data.first || list.isFetching} onClick={() => { setSelected(''); setFilters({ ...filters, page: filters.page - 1 }); }}>Previous</Button><Typography variant="body2">Page {list.data.page + 1} of {Math.max(list.data.totalPages, 1)}</Typography><Button disabled={list.data.last || list.isFetching} onClick={() => { setSelected(''); setFilters({ ...filters, page: filters.page + 1 }); }}>Next</Button></Stack></>}
      </Card>
      <Card variant="outlined" sx={{ p: 2.5, minWidth: 0 }}><Typography variant="h6" component="h2">Operation details</Typography>
        {!selected && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Select a transfer to inspect it.</Typography>}
        {detail.isFetching && <LoadingStatus label="Loading transfer…" />}
        {detail.isError && <Alert severity="error" sx={{ mt: 1 }}>{errorMessage(detail.error)} <Button onClick={() => void detail.refetch()}>Refresh details</Button></Alert>}
        {feedback?.id === selected && <Alert severity={feedback.error ? 'warning' : 'info'} sx={{ mt: 1 }}>{feedback.message}</Alert>}
        {item && <Stack spacing={1.5} sx={{ mt: 1, overflowWrap: 'anywhere' }}>
          <PayoutSummary item={item} scale={units?.[item.currency]} />
          <Typography variant="caption" color="text.secondary">Transfer ID · {item.transferId}</Typography>
          {item.payout?.canCheckStatus && <Alert severity="info">Payout unconfirmed. Check the original payment without resending it.</Alert>}
          {item.refundPending && <Alert severity="warning">Refund pending. Refresh the status to check for Wallet confirmation.</Alert>}
          {item.refunded && <Alert severity="success">
            Full refund confirmed · {displayAmount(item.totalDebitAmount, units?.[item.currency])} {item.currency} including the fee.
          </Alert>}
          {!item.refunded && <Typography variant="body2" color="text.secondary">
            {item.refundEligible ? (item.refundPending ? 'Eligible to resume the original refund.' : 'Eligible for a full refund.')
              : item.refundUnavailableReason ?? 'Refund unavailable.'}
          </Typography>}
          <PayoutHistory key={item.transferId} item={item} scale={units?.[item.currency]} disabled={actionsDisabled} />
          <Stack direction="row" flexWrap="wrap" gap={1}><Button disabled={actionsDisabled} onClick={() => void detail.refetch()}>Refresh</Button>
            {item.payout?.canCheckStatus && <Button variant="contained" disabled={!canCheck} onClick={() => void checkStatus()}>Check payout status</Button>}
            <Button variant="outlined" disabled={!canRefund} onClick={beginRefund}>{item.refundPending ? 'Resume refund' : 'Refund'}</Button>
          </Stack>
        </Stack>}
      </Card>
    </Box>
    <Dialog open={refundFor === item?.transferId} onClose={() => setRefundFor('')} fullWidth maxWidth="sm">
      <DialogTitle>{item?.refundPending ? 'Resume refund' : 'Refund transfer'}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ mb: 2 }}>
          {item?.refundPending ? 'Resume the original refund' : 'Confirm the refund'} for {item?.transferReference}. Transfer will recheck eligibility.
        </Typography>
        {item && <Typography sx={{ mb: 2 }}>
          Refund including fees · {displayAmount(item.totalDebitAmount, units?.[item.currency])} {item.currency}
        </Typography>}
        <TextField autoFocus fullWidth multiline minRows={2} label="Reason" value={reason} onChange={e => setReason(e.target.value)} helperText={`${reason.length}/500`} slotProps={{ htmlInput: { maxLength: 500 } }} />
        <Typography variant="caption" color="text.secondary">Reasons are not yet retained as a durable audit record.</Typography>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setRefundFor('')}>Cancel</Button>
        <Button variant="contained" disabled={!reason.trim() || reason.length > 500 || !canRefund} onClick={() => void submitRefund()}>
          {item?.refundPending ? 'Resume refund' : 'Confirm refund'}
        </Button>
      </DialogActions>
    </Dialog>
  </Box>;
}
