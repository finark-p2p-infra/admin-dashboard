import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert, Box, Button, Card, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel,
  Stack, Switch, Typography,
} from '@mui/material';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { FeeApiError, roundingSetting, type RoundingChange } from '../api/feesApi';

const queryKey = ['fee-rounding'];

/** Confirm against the displayed version. Re-read after every outcome and never retry a change automatically. */
export default function RoundingChargeSetting() {
  const queryClient = useQueryClient();
  const [confirmation, setConfirmation] = useState<RoundingChange | null>(null);
  const current = useQuery({ queryKey, queryFn: () => roundingSetting(), retry: false });
  const update = useMutation({
    mutationFn: (change: RoundingChange) => roundingSetting(change),
    retry: false,
    onSuccess: setting => { queryClient.setQueryData(queryKey, setting); },
    onSettled: () => queryClient.invalidateQueries({ queryKey }),
  });
  const setting = current.isSuccess ? current.data : undefined;
  const busy = update.isPending || current.isFetching;
  const stale = setting?.version !== confirmation?.expectedVersion;
  const conflict = update.error instanceof FeeApiError && update.error.status === 409;

  /** Submit only the version reviewed in the dialog, even if the query refreshed in the background. */
  function confirmChange() {
    if (busy || stale || !confirmation) return;
    update.mutate(confirmation);
    setConfirmation(null);
  }

  return <Card component="section" aria-labelledby="rounding-heading" variant="outlined" sx={{ p: 2.5, mb: 2.5 }}>
    <Stack spacing={1.5} direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }}>
      <Box>
        <Typography component="h2" variant="h6" id="rounding-heading">Collect rounding charge</Typography>
        <Typography variant="body2" color="text.secondary">
          For new quotes using “Use remaining budget”, collect the eligible rounding remainder only after every match settles.
          Existing quotes keep their original setting. Currency rounding always applies.
        </Typography>
      </Box>
      {setting && <FormControlLabel sx={{ flexShrink: 0 }} label={setting.enabled ? 'On' : 'Off'}
        control={<Switch checked={setting.enabled} disabled={busy}
          slotProps={{ input: { 'aria-labelledby': 'rounding-heading', role: 'switch' } }}
          onChange={(_, enabled) => setConfirmation({ enabled, expectedVersion: setting.version })} />} />}
    </Stack>
    {setting && <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1, overflowWrap: 'anywhere' }}>
      Version {setting.version} · {new Date(setting.changedAt).toLocaleString()} (local time) · {setting.changedBy ? 'Changed by ' + setting.changedBy : 'Initial setting'}
    </Typography>}
    {busy && <LoadingStatus label={update.isPending ? 'Saving rounding setting…' : 'Checking rounding setting…'} />}
    {current.isError && <Alert severity="error" sx={{ mt: 1.5 }}
      action={<Button disabled={busy} onClick={() => void current.refetch()}>Retry</Button>}>
      Rounding setting unavailable. {current.error.message}
    </Alert>}
    {update.isError && <Alert severity="warning" sx={{ mt: 1.5 }} onClose={() => update.reset()}>
      {conflict ? 'Another operator changed this setting. Review the current version before editing again.'
        : 'The change could not be confirmed. Check the current version before making another change.'} {update.error.message}
    </Alert>}
    {update.isSuccess && setting?.version === update.data.version && <Alert severity="success" role="status"
      sx={{ mt: 1.5 }} onClose={() => update.reset()}>Rounding collection is {setting.enabled ? 'on' : 'off'} for new quotes.</Alert>}
    <Dialog open={!!confirmation} onClose={() => setConfirmation(null)} aria-labelledby="rounding-confirmation" fullWidth maxWidth="xs">
      <DialogTitle id="rounding-confirmation">Turn rounding collection {confirmation?.enabled ? 'on' : 'off'}?</DialogTitle>
      <DialogContent>
        {stale ? <Alert severity="warning">Close this dialog and review the latest setting before continuing.</Alert>
          : <Typography>{confirmation?.enabled ? 'New eligible quotes will collect the remainder after full settlement.'
            : 'Customers will keep the rounding remainder on new quotes.'} Existing quotes stay unchanged.</Typography>}
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setConfirmation(null)}>Cancel</Button>
        <Button variant="contained" disabled={busy || stale} onClick={confirmChange}>Turn {confirmation?.enabled ? 'on' : 'off'}</Button>
      </DialogActions>
    </Dialog>
  </Card>;
}
