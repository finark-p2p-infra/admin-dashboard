import { Alert, Button, Card, Stack, Typography } from '@mui/material';
import { Link } from 'react-router-dom';
import { useAdminPermission, useAdminRead } from '../../../shared/http/AdminReadAccess';
import { depositGrants, getDeposit } from '../api/depositsApi';
import type { CreatedDeposit } from '../api/createDepositApi';
import PaymentHistory from './PaymentHistory';

/** Describe the recorded deposit. Payment success alone cannot establish a Wallet posting. */
function outcome({ status, paymentStatus }: CreatedDeposit) {
  if (status === 'COMPLETED') return 'Wallet credit confirmed.';
  if (status === 'REJECTED') return 'Deposit rejected. No Wallet credit was made.';
  if (status === 'FAILED' || status === 'FAILED_REQUIRES_REVIEW') return 'Wallet credit needs investigation. Check the existing deposit before taking further action.';
  if (paymentStatus === 'UNKNOWN') return 'The payment outcome is unknown. Check the recorded payment history before taking further action.';
  if (paymentStatus === 'PENDING') return 'Waiting for payment confirmation. No Wallet credit is confirmed.';
  if (status === 'PENDING') return 'Manual deposit pending review. No Wallet credit or fee has been posted.';
  return 'Wallet credit is still pending. Follow this deposit instead of submitting another one.';
}

/** Show only verified receipt fields and retrieve payment evidence through the authorized detail read. */
export default function CreatedDepositReceipt({ receipt, reset }: { receipt: CreatedDeposit; reset: () => void }) {
  const { depositId, depositReference, pricing, status, paymentStatus, currency } = receipt;
  const canRead = useAdminPermission(depositGrants.records);
  const history = useAdminPermission(depositGrants.history);
  const detail = useAdminRead(depositGrants.records, ['admin-deposit', depositId], signal => getDeposit(depositId, signal),
    Boolean(paymentStatus) && history);
  const payment = detail.data?.depositReference === depositReference ? detail.data.payment : null;
  const caution = paymentStatus === 'UNKNOWN' || ['REJECTED', 'FAILED', 'FAILED_REQUIRES_REVIEW'].includes(status);
  return <Card variant="outlined" sx={{ maxWidth: 680, p: { xs: 2, sm: 3 }, overflowWrap: 'anywhere' }}>
    <Stack spacing={2}>
      <Typography component="h2" variant="h6">Deposit {depositReference}</Typography>
      <Alert severity={status === 'COMPLETED' ? 'success' : caution ? 'warning' : 'info'}>{outcome(receipt)}</Alert>
      <Typography>Deposit · {status.replaceAll('_', ' ')}{paymentStatus && <> · Simulated payment · {paymentStatus}</>}</Typography>
      {pricing && <Typography>Gross {pricing.grossAmount} {currency} · Fee {pricing.feeAmount} {currency} · Net {pricing.netAmount} {currency}</Typography>}
      {detail.isError && <Alert severity="warning">Payment details are unavailable. Open the deposit to check again.</Alert>}
      <Stack direction="row" gap={1} flexWrap="wrap">
        {canRead && <Button variant="contained" component={Link} to={'/deposits?depositId=' + depositId}>Review deposit</Button>}
        {payment && history && <PaymentHistory depositId={depositId} paymentId={payment.paymentId} reference={depositReference} />}
        <Button onClick={reset}>New deposit</Button>
      </Stack>
    </Stack>
  </Card>;
}
