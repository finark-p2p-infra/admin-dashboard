import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import HistoryRounded from '@mui/icons-material/HistoryRounded';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { getPaymentHistory } from '../api/depositsApi';

const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

/** Read recorded delivery events only on demand. Distinct deliveries can share a provider event ID. */
export default function PaymentHistory({ depositId, paymentId, reference }: {
  depositId: string; paymentId: string; reference: string;
}) {
  const [open, setOpen] = useState(false);
  const history = useQuery({
    queryKey: ['deposit-payment-history', depositId, paymentId],
    queryFn: () => getPaymentHistory(depositId, paymentId),
    enabled: open, retry: false, refetchOnWindowFocus: false,
  });

  return <>
    <Button variant="outlined" startIcon={<HistoryRounded />} onClick={() => setOpen(true)} aria-haspopup="dialog">
      View payment history
    </Button>
    <Dialog open={open} onClose={() => setOpen(false)} fullWidth maxWidth="sm" aria-labelledby="payment-history-title">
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
        <Button onClick={() => setOpen(false)}>Close</Button>
      </DialogActions>
    </Dialog>
  </>;
}
