import { feeCurrencies } from '../../fees/feeAmounts';
import { displayAmount, type MinorUnits } from '../../../shared/utils/matchAmount';
import { useAdminRead } from '../../../shared/http/AdminReadAccess';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { fullAmountLabel, rehearsal } from '../../../shared/fullAmount';
import WithdrawalForm from './WithdrawalForm';
import PayoutHistory, { PayoutSummary, payoutLabel } from '../components/PayoutDetails';
import { checkPayout, getTransfer, isTransferStatus, payoutMethods, refundTransfer, searchTransfers, transferGrants, transferStatuses, type TransferFilters } from '../api/transfersApi';

const wideColumn = { display: { xs: 'none', md: 'table-cell' } };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Display the safe guidance selected by the Transfer client. */
function errorMessage(error: unknown): string { return error instanceof Error ? error.message : 'Unable to load transfers.'; }

/** Apply a supported status deep link and use bundled currency scales unless the rehearsal supplies its own. */
export default function TransfersPage({ units = feeCurrencies?.minorUnits }: { units?: MinorUnits }) {
  const [params] = useSearchParams();
  const requestedStatus = params.get('status') ?? '';
  const initialStatus = isTransferStatus(requestedStatus) ? requestedStatus : '';
  return <TransferOperations key={initialStatus} initialStatus={initialStatus} units={units} />;
}

/** Read stored transfers and withdrawals. Only the standalone rehearsal includes financial commands. */
function TransferOperations({ initialStatus, units }: { initialStatus: string; units?: MinorUnits }) {
  const client = useQueryClient();
  const [userId, setUserId] = useState('');
  const [reference, setReference] = useState('');
  const [status, setStatus] = useState(initialStatus);
  const [currency, setCurrency] = useState('');
  const [payoutMethod, setPayoutMethod] = useState('');
  const [filters, setFilters] = useState<TransferFilters>({ page: 0, status: initialStatus || undefined });
  const [selected, setSelected] = useState('');
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const [filterError, setFilterError] = useState('');
  const [feedback, setFeedback] = useState<{ id: string; message: string; error?: boolean }>();
  const [refundFor, setRefundFor] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useAdminRead(transferGrants.records, ['admin-transfers', filters], signal => searchTransfers(filters, signal));
  const detail = useAdminRead(transferGrants.records, ['admin-transfer', selected],
    signal => getTransfer(selected, signal), Boolean(selected));
  const item = detail.isSuccess && (rehearsal || !detail.isFetching) ? detail.data : undefined;
  const actionsDisabled = busy || detail.isFetching;
  const canRefund = !actionsDisabled && item?.refundEligible;
  const canCheck = !actionsDisabled && item?.payout?.canCheckStatus;
  // A failed refresh invalidates the open prompt, even if a later read succeeds.
  useEffect(() => { if (detail.isError) setRefundFor(''); }, [detail.isError]);

  // A short loading panel at the end of the page limits scrolling until the evidence renders.
  useEffect(() => {
    if (selected && !detail.isLoading && document.activeElement === heading.current) {
      heading.current?.scrollIntoView({ block: 'start' });
    }
  }, [selected, detail.isLoading]);

  /** Bring the selected panel into view even when it stacks below a long list. */
  function viewDetails(id: string) {
    setSelected(id);
    setFeedback(undefined);
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'start' });
  }

  /** Restore keyboard focus to the selected row without losing the current page or filters. */
  function backToList() {
    trigger.current?.focus({ preventScroll: true });
    trigger.current?.scrollIntoView({ block: 'center' });
  }

  /** Reset the page and selected evidence before applying the five server-side filters. */
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const user = userId.trim();
    if (user && !uuid.test(user)) { setFilterError('Enter a valid user ID.'); return; }
    const next = { page: 0, userId: user || undefined, status: status || undefined, transferReference: reference.trim() || undefined,
      currency: currency || undefined, payoutMethod: payoutMethod || undefined };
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
    <Typography color="text.secondary" sx={{ mb: 2.5 }}>{rehearsal
      ? 'Inspect payouts and Wallet activity, check unresolved payments and review refunds.'
      : 'Review recorded payouts, Wallet debits and refunds. This view is read-only.'}</Typography>
    <Alert severity="info" sx={{ mb: 2.5 }}>Payout adapters in this environment are simulations. A completed simulation does not mean money was sent to a bank.</Alert>
    {rehearsal && fullAmountLabel && <WithdrawalForm onCreated={id => { setSelected(id); setFeedback(undefined); void list.refetch(); }} />}
    <Card variant="outlined" sx={{ p: 2.5, mb: 2.5 }}>
      <Typography variant="h6" component="h2" sx={{ mb: 1 }}>Find transfers</Typography>
      <Box component="form" onSubmit={search}><Box sx={{ display: 'grid', gap: 1.5,
        gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(3, minmax(0, 1fr))' } }}>
        <TextField label="User ID" value={userId} onChange={e => setUserId(e.target.value)} size="small" fullWidth />
        <TextField label="Transfer reference" value={reference} onChange={e => setReference(e.target.value)} size="small" fullWidth />
        <TextField select label="Status" value={status} onChange={e => setStatus(e.target.value)} size="small" sx={{ minWidth: 175 }}><MenuItem value="">All statuses</MenuItem>{transferStatuses.map(s => <MenuItem key={s} value={s}>{s}</MenuItem>)}</TextField>
        <TextField select label="Currency" value={currency} onChange={e => setCurrency(e.target.value)} size="small">
          <MenuItem value="">All currencies</MenuItem>
          {Object.keys(units ?? {}).map(code => <MenuItem key={code} value={code}>{code}</MenuItem>)}
        </TextField>
        <TextField select label="Payout method" value={payoutMethod} onChange={e => setPayoutMethod(e.target.value)} size="small">
          <MenuItem value="">All methods</MenuItem>
          {payoutMethods.map(method => <MenuItem key={method} value={method}>{method.replaceAll('_', ' ')}</MenuItem>)}
        </TextField>
        <Button type="submit" variant="contained" sx={{ justifySelf: 'start' }}>Search</Button>
      </Box>{filterError && <Alert severity="error" sx={{ mt: 1 }}>{filterError}</Alert>}</Box>
    </Card>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', xl: 'minmax(0,1fr) 420px' }, gap: 2.5, alignItems: 'start' }}>
      <Card variant="outlined" sx={{ minWidth: 0 }}><Box sx={{ p: 2.5 }}><Typography variant="h6" component="h2">Operations</Typography>
        {list.isFetching && <LoadingStatus label="Loading transfers…" />}
        {list.isError && <Alert severity="error">{errorMessage(list.error)} <Button onClick={() => void list.refetch()}>Refresh list</Button></Alert>}
        {list.isSuccess && <Typography variant="body2" color="text.secondary">{list.data.totalElements} operations found</Typography>}</Box>
        {list.isSuccess && <>{list.data.content.length === 0 ? <Typography sx={{ px: 2.5, pb: 2.5 }} color="text.secondary">No operations match these filters.</Typography> :
          <TableContainer>
            <Table aria-label="Transfer operations">
              <TableHead><TableRow>
                <TableCell>Reference</TableCell>
                <TableCell sx={wideColumn}>Type</TableCell>
                <TableCell sx={wideColumn}>Amount</TableCell>
                <TableCell sx={wideColumn}>Transfer</TableCell>
                <TableCell sx={wideColumn}>Payout</TableCell>
                <TableCell sx={wideColumn}>Created</TableCell>
                <TableCell align="right">Details</TableCell>
              </TableRow></TableHead>
              <TableBody>{list.data.content.map(row => {
                const amount = displayAmount(row.amount, units?.[row.currency]) + ' ' + row.currency;
                const type = row.transferType.replaceAll('_', ' ');
                const created = new Date(row.createdAt).toLocaleString();
                return <TableRow key={row.transferId} selected={selected === row.transferId}>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>
                    <Typography variant="body2" fontWeight={600}>{row.transferReference}</Typography>
                    <Box sx={{ display: { md: 'none' }, mt: 0.5 }}>
                      <Typography variant="body2">{amount}</Typography>
                      <Typography variant="caption" color="text.secondary">{type} · {row.status}</Typography>
                      <Typography variant="body2">Payout · {payoutLabel(row)}</Typography>
                      <Typography variant="caption" color="text.secondary">{created}</Typography>
                    </Box>
                  </TableCell>
                  <TableCell sx={wideColumn}>{type}</TableCell>
                  <TableCell sx={wideColumn}>{amount}</TableCell>
                  <TableCell sx={wideColumn}><Chip size="small" variant="outlined" label={row.status} /></TableCell>
                  <TableCell sx={wideColumn}>{payoutLabel(row)}</TableCell>
                  <TableCell sx={wideColumn}>{created}</TableCell>
                  <TableCell align="right">
                    <Button ref={selected === row.transferId ? trigger : undefined} onClick={() => viewDetails(row.transferId)}
                      aria-label={'View transaction details for ' + row.transferReference}>View details</Button>
                  </TableCell>
                </TableRow>;
              })}</TableBody>
            </Table>
          </TableContainer>}
          <Stack direction="row" alignItems="center" spacing={1} sx={{ p: 2 }}><Button disabled={list.data.first || list.isFetching} onClick={() => { setSelected(''); setFilters({ ...filters, page: filters.page - 1 }); }}>Previous</Button><Typography variant="body2">Page {list.data.page + 1} of {Math.max(list.data.totalPages, 1)}</Typography><Button disabled={list.data.last || list.isFetching} onClick={() => { setSelected(''); setFilters({ ...filters, page: filters.page + 1 }); }}>Next</Button></Stack></>}
      </Card>
      <Card variant="outlined" sx={{ p: 2.5, minWidth: 0 }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap">
          <Typography variant="h6" component="h2" ref={heading} tabIndex={-1} sx={{ scrollMarginTop: 112 }}>Operation details</Typography>
          {selected && list.isSuccess && list.data.content.some(row => row.transferId === selected)
            && <Button onClick={backToList}>Back to list</Button>}
        </Stack>
        {!selected && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Select a transfer to inspect it.</Typography>}
        {detail.isFetching && <LoadingStatus label="Loading transfer…" />}
        {detail.isError && <Alert severity="error" sx={{ mt: 1 }}>{errorMessage(detail.error)} <Button onClick={() => void detail.refetch()}>Refresh details</Button></Alert>}
        {rehearsal && feedback?.id === selected && <Alert severity={feedback.error ? 'warning' : 'info'} sx={{ mt: 1 }}>{feedback.message}</Alert>}
        {item && <Stack spacing={1.5} sx={{ mt: 1, overflowWrap: 'anywhere' }}>
          <PayoutSummary item={item} scale={units?.[item.currency]} />
          <Typography variant="caption" color="text.secondary">Transfer ID · {item.transferId}</Typography>
          {item.payout?.canCheckStatus && <Alert severity="info">Payout unconfirmed.{rehearsal && ' Check the original payment without resending it.'}</Alert>}
          {item.refundPending && <Alert severity="warning">Refund pending. Wallet confirmation is outstanding.</Alert>}
          {item.refunded && <Alert severity="success">
            Full refund confirmed · {displayAmount(item.totalDebitAmount, units?.[item.currency])} {item.currency} including the fee.
          </Alert>}
          {rehearsal && !item.refunded && <Typography variant="body2" color="text.secondary">
            {item.refundEligible ? (item.refundPending ? 'Eligible to resume the original refund.' : 'Eligible for a full refund.')
              : item.refundUnavailableReason ?? 'Refund unavailable.'}
          </Typography>}
          <PayoutHistory key={item.transferId} item={item} scale={units?.[item.currency]} disabled={actionsDisabled} />
          <Stack direction="row" flexWrap="wrap" gap={1}><Button disabled={actionsDisabled} onClick={() => void detail.refetch()}>Refresh</Button>
            {rehearsal && item.payout?.canCheckStatus && <Button variant="contained" disabled={!canCheck} onClick={() => void checkStatus()}>Check payout status</Button>}
            {rehearsal && <Button variant="outlined" disabled={!canRefund} onClick={beginRefund}>{item.refundPending ? 'Resume refund' : 'Refund'}</Button>}
          </Stack>
        </Stack>}
      </Card>
    </Box>
    {rehearsal && <Dialog open={refundFor === item?.transferId} onClose={() => setRefundFor('')} fullWidth maxWidth="sm">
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
    </Dialog>}
  </Box>;
}
