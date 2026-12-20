import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import ArrowOutwardRounded from '@mui/icons-material/ArrowOutwardRounded';
import ReceiptLongRounded from '@mui/icons-material/ReceiptLongRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import { alpha, Alert, Box, Button, Card, Chip, Divider, Stack, TextField, Typography } from '@mui/material';
import DepositRecovery from './DepositRecovery';
import PaymentHistory from './PaymentHistory';
import { displayAmount, sameStoredAmount } from '../../../shared/utils/matchAmount';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { canCheckCredit, canCheckPayment, type Deposit, type DepositAction, type DepositAttempt } from '../api/depositsApi';

const states = {
  INITIATED: { label: 'Initiated', color: 'default', title: 'Review has not started', description: 'The deposit is waiting to enter the review queue.' },
  PENDING: { label: 'Pending', color: 'warning', title: 'Awaiting approval', description: 'Verify the payment before approving the wallet credit.' },
  VERIFIED: { label: 'Verified', color: 'info', title: 'Ready for wallet credit', description: 'The payment was verified. Continue approval to credit the wallet.' },
  CREDIT_PENDING: { label: 'Credit pending', color: 'warning', title: 'Credit awaiting confirmation', description: 'Check the original wallet credit. This check cannot add funds or send another credit request.' },
  COMPLETED: { label: 'Completed', color: 'success', title: 'Wallet credited' },
  REJECTED: { label: 'Rejected', color: 'error', title: 'Deposit rejected' },
  FAILED: { label: 'Failed', color: 'error', title: 'Deposit failed' },
  FAILED_REQUIRES_REVIEW: { label: 'Needs investigation', color: 'warning', title: 'Wallet credit needs investigation', description: 'Review the payment and Wallet records using the deposit ID.' },
} as const;
const amountFormat = new Intl.NumberFormat('en-CA');
const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'long', timeStyle: 'short' });

type SubmitAction = (action: DepositAction, body: DepositAttempt['body']) => void;

interface DepositDetailsProps {
  scale?: number;
  deposit?: Deposit;
  loading: boolean;
  refreshing: boolean;
  error?: string;
  actionFeedback: ReactNode;
  actionsDisabled: boolean;
  onRefresh: () => void;
  onAction: SubmitAction;
  onCheckPayment: () => void;
  onRecover: (reason: string, confirmed: boolean) => void;
}

/** Group the whole digits while retaining the original value whenever it exceeds the currency scale. */
function formatAmount(amount: string, scale: number | undefined): string {
  const parts = /^(\d+)(\.\d+)?$/.exec(displayAmount(amount, scale));
  if (!parts) return amount;
  return amountFormat.format(BigInt(parts[1])) + (parts[2] ?? '');
}

/** Keep provider collection, deposit decisions and the original Wallet receipt visibly separate. */
function depositState(deposit: Deposit) {
  if (deposit.paymentSource === 'PROVIDER') {
    if (deposit.status === 'PENDING') return { ...states.PENDING, title: 'Collection unresolved',
      description: 'The wallet has not been credited. Review the provider evidence below.' };
    if (deposit.status === 'VERIFIED') return { ...states.VERIFIED, title: 'Payment verified',
      description: 'The wallet credit is not yet confirmed.' };
    if (deposit.status === 'REJECTED') return { ...states.REJECTED, description: 'Start a new deposit to try again.' };
  }
  return Object.hasOwn(states, deposit.status) ? states[deposit.status as keyof typeof states] : undefined;
}

/** Describe posting independently of the current provider outcome. */
function creditLabel(status: string): string {
  if (status === 'COMPLETED') return 'Confirmed';
  if (status === 'CREDIT_PENDING') return 'Awaiting confirmation';
  if (status === 'FAILED_REQUIRES_REVIEW') return 'Requires investigation';
  return 'Not credited';
}

/** Present payment evidence and reset any open recovery confirmation when the reviewed terms change. */
export default function DepositDetails({ deposit, scale, loading, refreshing, error, actionFeedback,
  actionsDisabled, onRefresh, onAction, onCheckPayment, onRecover }: DepositDetailsProps) {
  const state = deposit && depositState(deposit);
  const payment = deposit?.payment;

  return (
    <Card variant="outlined" component="section" aria-labelledby="deposit-details-heading">
      <Stack direction="row" alignItems="center" flexWrap="wrap" gap={1.5} sx={{ p: { xs: 2, sm: 3 } }}>
        <Box sx={(theme) => ({ width: 42, height: 42, flexShrink: 0, display: 'grid', placeItems: 'center',
          borderRadius: 2, color: 'primary.main', bgcolor: alpha(theme.palette.primary.main, 0.12) })}>
          <ReceiptLongRounded aria-hidden fontSize="small" />
        </Box>
        <Box sx={{ flex: '1 1 140px', minWidth: 0 }}>
          <Typography id="deposit-details-heading" component="h2" variant="h6" tabIndex={-1}>Deposit details</Typography>
          {deposit && <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
            {deposit.depositReference}
          </Typography>}
        </Box>
        {deposit && <Chip label={state?.label ?? deposit.status.replaceAll('_', ' ')} color={state?.color ?? 'default'} size="small" variant="outlined" />}
        <Button size="small" variant="outlined" startIcon={<RefreshRounded />} onClick={onRefresh} disabled={refreshing}>
          {refreshing && !loading ? 'Refreshing…' : 'Refresh status'}
        </Button>
      </Stack>
      <Divider />
      <Stack spacing={2.5} sx={{ p: { xs: 2, sm: 3 } }}>
        {loading && <LoadingStatus label="Loading deposit…" />}
        {error && <Alert severity="error">{error}</Alert>}
        {actionFeedback}
        {deposit && <>
          {payment?.reviewRequired && <Alert severity="warning">
            Payment evidence requires investigation. Check the payment history before taking further action.
          </Alert>}
          <Box sx={(theme) => ({ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'minmax(0, 1fr) minmax(0, 1fr)' },
            gap: 2, alignItems: 'center', p: { xs: 2, sm: 2.5 }, borderRadius: 2,
            border: '1px solid', borderColor: alpha(theme.palette.primary.main, 0.2), bgcolor: alpha(theme.palette.primary.main, 0.06) })}>
            <Box>
              <Typography variant="body2" color="text.secondary">{deposit.pricing ? 'Gross deposit' : 'Deposit amount'}</Typography>
              <Typography variant="h4" component="p" sx={{ fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
                {formatAmount(deposit.amount, scale)} <Typography component="span" variant="body1" color="text.secondary" fontWeight={650}>{deposit.currency}</Typography>
              </Typography>
            </Box>
            {state && <Box>
              <Typography fontWeight={700}>{state.title}</Typography>
              {'description' in state && <Typography variant="body2" color="text.secondary">{state.description}</Typography>}
            </Box>}
            {deposit.pricing ? <>
              <Box><Typography variant="body2" color="text.secondary">Included deposit fee</Typography>
                <Typography fontWeight={650}>{formatAmount(deposit.pricing.feeAmount, scale)} {deposit.currency}</Typography></Box>
              <Box><Typography variant="body2" color="text.secondary">
                {deposit.pricing.posted ? 'Net Wallet credit · Posted' : 'Net Wallet credit · Unconfirmed'}
              </Typography>
                <Typography fontWeight={650}>{formatAmount(deposit.pricing.netAmount, scale)} {deposit.currency}</Typography></Box>
            </> : <Typography variant="body2" color="text.secondary">Fee breakdown unavailable for this deposit.</Typography>}
          </Box>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 2.5,
            '& dl': { display: 'grid', gap: 1.25, m: 0 }, '& dt': { color: 'text.secondary', fontSize: '0.8125rem' },
            '& dd': { m: 0, mt: 0.25, fontSize: '0.875rem', overflowWrap: 'anywhere' } }}>
            <Box>
              <Typography component="h3" variant="subtitle2" sx={{ mb: 1 }}>Record details</Typography>
              <Box component="dl">
                <Box><Box component="dt">Payment source</Box><Box component="dd">{payment ? 'Provider · Simulated' : 'Manual'}</Box></Box>
                <Box><Box component="dt">Payment method</Box><Box component="dd">{deposit.paymentMethod?.replaceAll('_', ' ') ?? 'Unavailable'}</Box></Box>
                <Box><Box component="dt">Wallet credit</Box><Box component="dd">{creditLabel(deposit.status)}</Box></Box>
                <Box><Box component="dt">Created</Box><Box component="dd">{dateFormat.format(new Date(deposit.createdAt))}</Box></Box>
                <Box><Box component="dt">Deposit ID</Box><Box component="dd">{deposit.depositId}</Box></Box>
                <Box><Box component="dt">User ID</Box><Box component="dd">{deposit.userId}</Box></Box>
              </Box>
              <Button component={Link} to={`/users-wallets/${deposit.userId}`} size="small" endIcon={<ArrowOutwardRounded />} sx={{ mt: 1, ml: -0.5 }}>
                View user
              </Button>
            </Box>
            <Box>
              <Typography component="h3" variant="subtitle2" sx={{ mb: 1 }}>Payment evidence</Typography>
              {payment ? <Box component="dl">
                <Box><Box component="dt">Provider</Box><Box component="dd">{payment.provider}</Box></Box>
                <Box><Box component="dt">Collection status</Box><Box component="dd">{payment.status}</Box></Box>
                <Box><Box component="dt">Provider reference</Box><Box component="dd">{payment.providerReference ?? 'Unavailable'}</Box></Box>
                {payment.confirmedAt && <Box><Box component="dt">Collection confirmed</Box>
                  <Box component="dd">{dateFormat.format(new Date(payment.confirmedAt))}</Box></Box>}
                <Box><Box component="dt">Payment ID</Box><Box component="dd">{payment.paymentId}</Box></Box>
                <Box><Box component="dt">Wallet credit reference</Box><Box component="dd">{payment.walletCreditReference}</Box></Box>
                {payment.walletLedgerReference && <Box><Box component="dt">Wallet ledger entry</Box>
                  <Box component="dd">{payment.walletLedgerReference}</Box></Box>}
              </Box> : <Box component="dl">
                <Box><Box component="dt">Bank reference</Box><Box component="dd">{deposit.externalBankReference || 'Not provided'}</Box></Box>
                <Box><Box component="dt">Proof file reference</Box><Box component="dd">{deposit.proofFileUrl || 'Not provided'}</Box></Box>
              </Box>}
            </Box>
          </Box>
          {payment && <Stack spacing={1}>
            {canCheckPayment(deposit) && <Typography variant="body2" color="text.secondary">
              Checking with the original provider can credit the wallet if the collection is confirmed.
            </Typography>}
            <Stack direction="row" flexWrap="wrap" gap={1}>
              {canCheckPayment(deposit) && <Button variant="contained" disabled={actionsDisabled}
                onClick={onCheckPayment}>Check payment status</Button>}
              <PaymentHistory key={payment.paymentId} depositId={deposit.depositId}
                paymentId={payment.paymentId} reference={deposit.depositReference} />
            </Stack>
          </Stack>}
          <DepositActions key={deposit.depositId} deposit={deposit} disabled={actionsDisabled} onAction={onAction} />
          {deposit.recovery && <DepositRecovery key={JSON.stringify([deposit.depositId, deposit.userId, deposit.depositReference,
            deposit.status, deposit.amount, deposit.currency, deposit.pricing, payment, deposit.recovery])}
            deposit={deposit} disabled={actionsDisabled} onConfirm={onRecover} />}
        </>}
      </Stack>
    </Card>
  );
}

/** Restrict approval and rejection to manual funding. Wallet checks can apply to either source. */
function DepositActions({ deposit, disabled, onAction }: { deposit: Deposit; disabled: boolean; onAction: SubmitAction }) {
  const [amount, setAmount] = useState<string | undefined>(undefined);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const confirmedAmount = amount ?? deposit.amount;
  const matchesDeposit = sameStoredAmount(deposit.amount, confirmedAmount.trim());
  const canApprove = deposit.status === 'PENDING' || deposit.status === 'VERIFIED';
  const canReject = deposit.status === 'PENDING';

  /** Require the original deposit value even when that historical amount exceeds today's minor units. */
  function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!disabled && matchesDeposit) onAction('approve', { confirmedAmount: confirmedAmount.trim(), adminNote: note });
  }

  /** Require a nonblank rejection reason before sending the review decision. */
  function reject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!disabled && reason.trim()) onAction('reject', { rejectionReason: reason.trim() });
  }

  if (canCheckCredit(deposit)) {
    return <Box><Button variant="contained" disabled={disabled} onClick={() => onAction('check-credit', {})}>Check credit status</Button></Box>;
  }
  if (deposit.paymentSource === 'PROVIDER' || !canApprove) return null;

  return (
    <Box component="section" aria-label="Review actions">
      <Divider sx={{ mb: 2 }} />
      <Typography component="h3" variant="subtitle2" sx={{ mb: 1.25 }}>Review actions</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: canReject ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 520px)' }, gap: 1.5 }}>
        <Stack component="form" onSubmit={approve} spacing={1.5} sx={{ p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
          <Typography fontWeight={700}>Approve deposit</Typography>
          <TextField label="Confirmed amount" value={confirmedAmount} onChange={(event) => setAmount(event.target.value)} size="small"
            error={!matchesDeposit} helperText={`Must match the recorded ${deposit.amount} ${deposit.currency}.`} slotProps={{ htmlInput: { inputMode: 'decimal' } }} disabled={disabled} />
          <TextField label="Admin note" value={note} onChange={(event) => setNote(event.target.value)} size="small" placeholder="Optional" disabled={disabled} />
          <Button type="submit" variant="contained" disabled={disabled || !matchesDeposit} sx={{ alignSelf: 'flex-start' }}>Approve and credit wallet</Button>
        </Stack>
        {canReject && <Stack component="form" onSubmit={reject} spacing={1.5} sx={{ p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
          <Typography fontWeight={700}>Reject deposit</Typography>
          <TextField label="Rejection reason" value={reason} onChange={(event) => setReason(event.target.value)} size="small" multiline minRows={2} disabled={disabled} />
          <Button type="submit" color="error" variant="outlined" disabled={disabled || !reason.trim()} sx={{ alignSelf: 'flex-start' }}>Reject deposit</Button>
        </Stack>}
      </Box>
    </Box>
  );
}
