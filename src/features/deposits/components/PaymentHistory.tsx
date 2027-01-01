import { useState } from 'react';
import { useAdminRead } from '../../../shared/http/AdminReadAccess';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import HistoryRounded from '@mui/icons-material/HistoryRounded';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { depositGrants, getPaymentHistory } from '../api/depositsApi';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

type Selection = { depositId: string; paymentId: string; reference: string };

/** Mount the history query only while the administrator is viewing this provider payment. */
export default function PaymentHistory(selection: Selection) {
  const [open, setOpen] = useState(false);
  return <>
    <Button variant="outlined" startIcon={<HistoryRounded />} onClick={() => setOpen(true)} aria-haspopup="dialog">
      View payment history
    </Button>
    {open && <HistoryDialog {...selection} close={() => setOpen(false)} />}
  </>;
}

/** Unmount on close to abort late replies. Keep distinct deliveries in server receipt order. */
function HistoryDialog({ depositId, paymentId, reference, close }: Selection & { close: () => void }) {
  const history = useAdminRead(depositGrants.history, ['deposit-payment-history', depositId, paymentId],
    signal => getPaymentHistory(depositId, paymentId, signal));

  return (
    <Dialog open onClose={close} fullWidth maxWidth="sm" aria-labelledby="payment-history-title">
      <DialogTitle id="payment-history-title">Payment history</DialogTitle>
      <DialogContent dividers sx={{ overflowWrap: 'anywhere' }}>
        <Typography variant="subtitle2">Deposit {reference} · Simulated</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Recorded events in order of receipt, oldest first.</Typography>
        {history.isFetching ? <LoadingStatus label="Loading payment history…" />
          : history.isError ? <Alert severity="error" action={<Button onClick={() => void history.refetch()}>Retry</Button>}>
            {history.error.message}
          </Alert>
          : history.data?.length ? <Stack component="ol" spacing={1.5} sx={{ listStyle: 'none', m: 0, p: 0 }}>
            {history.data.map(event => <Box key={event.eventId} component="li"
              sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 2 }}>
              <Typography fontWeight={700}>{event.type.replaceAll('_', ' ')} · {event.status}</Typography>
              <Typography variant="body2" color="text.secondary">
                Received {dateTime.format(new Date(event.receivedAt))}
              </Typography>
              <Typography variant="body2" sx={{ my: 1 }}>{event.decision.replaceAll('_', ' ')} · {event.message}</Typography>
              <Box sx={{ typography: 'caption', color: 'text.secondary' }}>
                {event.code && <div>Code · {event.code}</div>}
                {event.providerEventAt && <div>Provider time · {dateTime.format(new Date(event.providerEventAt))}</div>}
                {event.providerEventId && <div>Provider event · {event.providerEventId}</div>}
                <div>Delivery · {event.eventId}</div>
                <div>Correlation ID · {event.correlationId}</div>
              </Box>
            </Box>)}
          </Stack> : <Alert severity="info">No payment events recorded yet.</Alert>}
      </DialogContent>
      <DialogActions>
        <Button disabled={history.isFetching} onClick={() => void history.refetch()}>Refresh history</Button>
        <Button onClick={close}>Close</Button>
      </DialogActions>
    </Dialog>
  );
}
