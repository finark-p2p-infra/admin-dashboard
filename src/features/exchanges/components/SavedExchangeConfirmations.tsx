import { useRef, useState } from 'react';
import { Alert, Button, Card, Stack, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink } from 'react-router-dom';
import { resumeExchangeConfirmation, savedExchangeConfirmations, type SavedConfirmation } from '../api/exchangeConfirmations';
import { exchangeHistoryPath, readableCaseCode } from '../casePresentation';

/** Offer retries for unresolved confirmations saved by this browser. */
export default function SavedExchangeConfirmations() {
  const queryClient = useQueryClient();
  const [confirmations, setConfirmations] = useState(savedExchangeConfirmations);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; severity: 'info' | 'warning'; batchId?: string } | null>(null);
  const requestInProgress = useRef(false);

  /** Replay a saved confirmation and refresh the queue and history after Matching reports its state. */
  async function resume(confirmation: SavedConfirmation) {
    if (requestInProgress.current) return;
    requestInProgress.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      const outcome = await resumeExchangeConfirmation(confirmation);
      setConfirmations(savedExchangeConfirmations());
      if (outcome.kind !== 'reported') {
        setFeedback({ message: outcome.message, severity: 'warning' });
        return;
      }
      const { batchId, status } = outcome.result;
      setFeedback({ severity: 'info', message: `Confirmation status: ${readableCaseCode(status)}.`, batchId });
      void queryClient.invalidateQueries({ queryKey: ['operations-exchange-cases'] });
      void queryClient.invalidateQueries({ queryKey: ['operations-exchange-case'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-exchanges'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-exchange', batchId] });
    } finally {
      requestInProgress.current = false;
      setBusy(false);
    }
  }

  if (!confirmations.length && !feedback) return null;

  return <Card component="section" aria-labelledby="saved-confirmations-heading" variant="outlined" sx={{ p: 2.5, mb: 2.5 }}>
    <Stack spacing={1.5}>
      <Typography id="saved-confirmations-heading" variant="h6" component="h2">Saved confirmations</Typography>
      {feedback && <Alert severity={feedback.severity} onClose={() => setFeedback(null)}>
        {feedback.message}
        {feedback.batchId && <Button component={RouterLink} to={exchangeHistoryPath(feedback.batchId)} size="small" color="inherit">View exchange</Button>}
      </Alert>}
      {confirmations.map(confirmation => <Stack key={confirmation.quoteId} direction={{ xs: 'column', md: 'row' }}
        spacing={1} alignItems={{ md: 'center' }} justifyContent="space-between">
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
          {confirmation.batchId ? `Exchange ${confirmation.batchId}` : `Quote ${confirmation.quoteId} · Outcome unknown`}
        </Typography>
        <Stack direction="row" flexWrap="wrap" gap={1}>
          {confirmation.batchId && <Button component={RouterLink} to={exchangeHistoryPath(confirmation.batchId)} size="small">View exchange</Button>}
          <Button size="small" variant="outlined" disabled={busy} onClick={() => void resume(confirmation)}>
            {confirmation.batchId ? 'Resume settlement' : 'Retry confirmation'}
          </Button>
        </Stack>
      </Stack>)}
    </Stack>
  </Card>;
}
