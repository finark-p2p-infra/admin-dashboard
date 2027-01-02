import { useState } from 'react';
import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import { rehearsal } from '../../../shared/fullAmount';
import { canRecover, validRecoveryReason, type Deposit } from '../api/depositsApi';

interface Props {
  deposit: Deposit;
  disabled: boolean;
  onConfirm: (reason: string, confirmed: boolean) => void;
}

/** Require fresh confirmation of manual approval or provider evidence before each eligible recovery. */
export default function DepositRecovery({ deposit, disabled, onConfirm }: Props) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const { recovery } = deposit;
  if (!recovery) return null;
  const waiting = recovery.action === 'WAIT';
  const resuming = recovery.action === 'RESUME';
  const refused = deposit.status === 'FAILED_REQUIRES_REVIEW';
  const label = resuming ? 'Resume recovery' : 'Recover deposit';
  const enabled = canRecover(deposit) && !disabled && confirmed && validRecoveryReason(reason);

  /** Discard the reason and attestation on cancellation or dispatch. */
  function close() {
    setOpen(false);
    setConfirmed(false);
    setReason('');
  }

  return <Stack spacing={1.5} alignItems="flex-start">
    {(waiting || resuming) && <Alert severity="info">
      Recovery pending. {waiting ? 'Refresh status in 30 seconds to check progress.'
        : 'Check credit status or resume the same recovery when Wallet is available.'}
    </Alert>}
    {recovery.action === 'NONE' && deposit.status === 'CREDIT_PENDING' &&
      <Alert severity="warning">Recovery is unavailable. Investigate the original Wallet credit.</Alert>}
    {rehearsal && recovery.reference && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
      Recovery reference {recovery.reference}
    </Typography>}
    {canRecover(deposit) && <>
      <Button variant="outlined" disabled={disabled} onClick={() => setOpen(true)}>{label}</Button>
      <Dialog open={open} onClose={close} fullWidth maxWidth="sm" aria-labelledby="deposit-recovery-title">
        <DialogTitle id="deposit-recovery-title">{label}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ overflowWrap: 'anywhere' }}>
            <Box>
              <Typography fontWeight={700}>{deposit.amount} {deposit.currency} · {deposit.status.replaceAll('_', ' ')}</Typography>
              <Typography variant="body2">Deposit {deposit.depositReference}</Typography>
              <Typography variant="body2">Customer {deposit.userId}</Typography>
              <Typography variant="body2">Record version {recovery.version}</Typography>
              {recovery.reference && <Typography variant="body2">Recovery reference {recovery.reference}</Typography>}
            </Box>
            <Alert severity="warning">Wallet will check the original credit. If missing and eligible,
              it will add {deposit.pricing?.netAmount ?? deposit.amount} {deposit.currency} to this customer’s available balance.</Alert>
            <TextField label="Reason for recovery" required value={reason} onChange={event => setReason(event.target.value)}
              slotProps={{ htmlInput: { maxLength: 250 } }} helperText="Keep bank details and proof links out of the reason."
              error={Boolean(reason) && !validRecoveryReason(reason)} />
            <FormControlLabel control={<Checkbox checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />}
              label={(deposit.paymentSource === 'PROVIDER'
                ? 'I verified the provider confirmation, customer and wallet. The payment has not been reversed.'
                : 'I verified the original approval, payment receipt, customer and wallet. The payment has not been reversed.')
                + (refused ? ' I confirmed that the cause of the refusal was corrected.' : '')} />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={close}>Cancel</Button>
          <Button variant="contained" disabled={!enabled} onClick={() => {
            if (!enabled) return;
            close();
            onConfirm(reason, confirmed);
          }}>Confirm recovery</Button>
        </DialogActions>
      </Dialog>
    </>}
  </Stack>;
}
