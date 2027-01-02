import HistoryRounded from '@mui/icons-material/HistoryRounded';
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Stack, Typography } from '@mui/material';
import { useAdminPermission, useAdminRead } from '../../../shared/http/AdminReadAccess';
import { useState } from 'react';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { displayAmount } from '../../../shared/utils/matchAmount';
import { getPayoutHistory, transferGrants, type AdminTransfer } from '../api/transfersApi';

interface PayoutProps { item: AdminTransfer; scale: number | undefined }

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

/** Distinguish a missing attempt from missing information on an older transfer. */
export function payoutLabel(item: AdminTransfer): string {
  if (!item.payout) return 'Payout information unavailable';
  return item.payout.status === 'NOT_ATTEMPTED' ? 'No payout attempted' : item.payout.status;
}

/** Display recorded amounts and evidence. Legacy additive transfers store the payout in amount. */
export function PayoutSummary({ item, scale }: PayoutProps) {
  const payout = item.payout;
  const net = payout?.payoutAmount ?? item.pricing?.payoutAmount ?? item.amount;
  const debit = item.walletDebitReference ? 'Confirmed' : item.failureCode === 'WALLET_DEBIT_FAILED' ? 'Declined' : 'Unconfirmed';
  const refund = item.refunded ? 'Confirmed' : item.refundPending ? 'Pending' : 'Not started';
  return <Stack spacing={1} sx={{ overflowWrap: 'anywhere', typography: 'body2' }}>
    <Stack direction="row" flexWrap="wrap" alignItems="center" gap={1}>
      <Typography fontWeight={700}>{item.transferReference}</Typography>
      <Chip size="small" variant="outlined" label={item.payoutMode} />
    </Stack>
    <div>Transfer · {item.transferType.replaceAll('_', ' ')} · {item.status}</div>
    <div>Customer · {item.userId}</div>
    <div>Recipient · {item.maskedRecipient ?? 'Unavailable'}</div>
    {item.failureCode && <div>Failure · {item.failureCode}</div>}
    {item.failureReason && <div>Reason · {item.failureReason}</div>}
    <Divider />
    <Typography fontWeight={600}>Payout · {payoutLabel(item)}</Typography>
    <div>Method · {item.payoutMethod.replaceAll('_', ' ')}</div>
    <div>Provider · {payout?.provider ?? 'Unavailable'}</div>
    {payout?.attemptId && <div>Attempt · {payout.attemptId}</div>}
    {item.providerReference && <div>Provider reference · {item.providerReference}</div>}
    <div>Gross amount · {displayAmount(item.pricing?.grossAmount ?? item.totalDebitAmount, scale)} {item.currency}</div>
    <div>{item.pricing ? 'Included fee' : 'Recorded fee'} · {displayAmount(item.fee, scale)} {item.currency}</div>
    {!item.pricing && <div>Pricing breakdown · Unavailable</div>}
    <div>Net payout instruction · {displayAmount(net, scale)} {item.currency}</div>
    {payout?.reviewRequired && <Alert severity="warning">Conflicting payout evidence requires investigation.</Alert>}
    <Divider />
    <Typography fontWeight={600}>Wallet debit · {debit}</Typography>
    <div>Total debit · {displayAmount(item.totalDebitAmount, scale)} {item.currency}</div>
    {item.walletDebitReference && <div>Debit reference · {item.walletDebitReference}</div>}
    {payout?.feeLedgerEntryId && <div>Fee posting · {payout.feeLedgerEntryId}</div>}
    <div>Refund · {refund}</div>
    {item.walletRefundReference && <div>Refund reference · {item.walletRefundReference}</div>}
    {payout?.feeReversalEntryId && <div>Fee reversal · {payout.feeReversalEntryId}</div>}
  </Stack>;
}

/** Check the separate history grant before mounting any history controls or starting a request. */
export default function PayoutHistory({ item, scale, disabled }: PayoutProps & { disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const allowed = useAdminPermission(transferGrants.history);
  if (!allowed) return null;
  return <>
    <Button variant="outlined" startIcon={<HistoryRounded />} disabled={disabled}
      onClick={() => setOpen(true)} aria-haspopup="dialog">View payout history</Button>
    {open && <HistoryDialog item={item} scale={scale} close={() => setOpen(false)} />}
  </>;
}

/** Read in receipt order only while the selected record's dialog is mounted. Closing cancels the request. */
function HistoryDialog({ item, scale, close }: PayoutProps & { close: () => void }) {
  const history = useAdminRead(transferGrants.history, ['transfer-payout-history', item.transferId],
    signal => getPayoutHistory(item.transferId, signal));
  return (
    <Dialog open onClose={close} fullWidth maxWidth="md" aria-labelledby="payout-history-title">
      <DialogTitle id="payout-history-title">Payout history</DialogTitle>
      <DialogContent dividers sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '2fr 3fr' },
        gap: 2.5, alignItems: 'start', overflowWrap: 'anywhere' }}>
        <PayoutSummary item={item} scale={scale} />
        <Box>
          <Typography variant="subtitle2" sx={{ mb: 1 }}>Recorded events · oldest first</Typography>
          {history.isFetching ? <LoadingStatus label="Loading payout history…" />
            : history.isError ? <Alert severity="error">{history.error.message}</Alert>
            : history.data?.length ? <Stack component="ol" spacing={1.5} sx={{ listStyle: 'none', m: 0, p: 0 }}>
              {history.data.map(event => <Box key={event.eventId} component="li"
                sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 2 }}>
                <Typography fontWeight={600}>{event.type.replaceAll('_', ' ')}{event.status && ' · ' + event.status}</Typography>
                <Typography variant="body2" color="text.secondary">
                  {event.source} · {dateTime.format(new Date(event.recordedAt))}
                </Typography>
                <Typography variant="body2" sx={{ my: 1 }}>{event.decision.replaceAll('_', ' ')} · {event.message}</Typography>
                <Box sx={{ typography: 'caption', color: 'text.secondary' }}>
                  {event.code && <div>Code · {event.code}</div>}
                  {event.attemptId && <div>Attempt · {event.attemptId}</div>}
                  {event.providerReference && <div>Provider reference · {event.providerReference}</div>}
                  {event.providerEventAt && <div>Provider time · {dateTime.format(new Date(event.providerEventAt))}</div>}
                  {event.providerEventId && <div>Provider event · {event.providerEventId}</div>}
                  <div>Delivery · {event.eventId}</div>
                  <div>Correlation ID · {event.correlationId}</div>
                </Box>
              </Box>)}
            </Stack> : <Alert severity="info">No payout events recorded yet.</Alert>}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button disabled={history.isFetching} onClick={() => void history.refetch()}>Refresh history</Button>
        <Button onClick={close}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
