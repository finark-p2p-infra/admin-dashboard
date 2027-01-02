import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import ArrowOutwardRounded from '@mui/icons-material/ArrowOutwardRounded';
import ReceiptLongRounded from '@mui/icons-material/ReceiptLongRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import { alpha, Alert, Box, Button, Card, Checkbox, Chip, Divider, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import DepositRecovery from './DepositRecovery';
import PaymentHistory from './PaymentHistory';
import { displayAmount, sameStoredAmount } from '../../../shared/utils/matchAmount';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { rehearsal } from '../../../shared/fullAmount';
import { useAdminPermission } from '../../../shared/http/AdminReadAccess';
import type { AdminSession } from '../../session/sessionApi';
import { allowsDepositAction, hasDepositGrant, depositGrants, type Deposit, type DepositAction, type DepositAttempt } from '../api/depositsApi';

const states = {
  INITIATED: { label: 'Initiated', color: 'default', title: 'Review has not started', description: 'The deposit is waiting to enter the review queue.' },
  PENDING: { label: 'Pending', color: 'warning', title: 'Awaiting verification', description: 'Payment has not been verified.' },
  VERIFIED: { label: 'Verified', color: 'info', title: 'Payment verified', description: 'The wallet credit is not yet confirmed.' },
  CREDIT_PENDING: { label: 'Credit pending', color: 'warning', title: 'Credit awaiting confirmation', description: 'The original Wallet credit has not yet been confirmed.' },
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
  onRefresh: () => void;
  commands?: {
    session?: AdminSession;
    actionFeedback: ReactNode;
    actionsDisabled: boolean;
    onAction: SubmitAction;
    onCheckPayment: () => void;
    onRecover: (reason: string, confirmed: boolean) => void;
  };
}

/** Group the whole digits while retaining the original value whenever it exceeds the currency scale. */
export function formatAmount(amount: string, scale: number | undefined): string {
  const parts = /^(\d+)(\.\d+)?$/.exec(displayAmount(amount, scale));
  if (!parts) return amount;
  return amountFormat.format(BigInt(parts[1])) + (parts[2] ?? '');
}

/** Keep provider collection, deposit decisions and the original Wallet receipt visibly separate. */
function depositState(deposit: Deposit) {
  if (deposit.paymentSource === 'PROVIDER' && deposit.status === 'PENDING') {
    return { ...states.PENDING, title: 'Collection unresolved',
      description: 'The wallet has not been credited. Review the provider evidence below.' };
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

/** Show the recorded evidence. Only the separate history grant permits opening the provider timeline. */
export default function DepositDetails({ deposit, scale, loading, refreshing, error, onRefresh, commands }: DepositDetailsProps) {
  const showHistory = useAdminPermission(depositGrants.history);
  const state = deposit && depositState(deposit);
  const payment = deposit?.payment;
  const session = commands?.session;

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
        {commands?.actionFeedback}
        {deposit && <>
          {payment?.reviewRequired && <Alert severity="warning">
            Payment evidence requires investigation.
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
                {!rehearsal && <>
                  <Box><Box component="dt">Created by</Box><Box component="dd">{deposit.createdByAdminId ?? 'Unknown'}</Box></Box>
                  <Box><Box component="dt">Decision by</Box><Box component="dd">{deposit.decidedByAdminId
                    ?? (payment ? 'Provider verification' : deposit.status === 'PENDING' ? 'Awaiting decision' : 'Unknown')}</Box></Box>
                  {deposit.recovery && <Box><Box component="dt">Recovery</Box><Box component="dd">
                    {{ NONE: 'No action available', WAIT: 'In progress', RECOVER: 'Eligible for review', RESUME: 'Awaiting confirmation to resume' }[deposit.recovery.action]}
                  </Box></Box>}
                </>}
                {!rehearsal && deposit.recovery?.reference && <Box>
                  <Box component="dt">Recovery reference</Box><Box component="dd">{deposit.recovery.reference}</Box>
                </Box>}
              </Box>
              {rehearsal && <Button component={Link} to={`/users-wallets/${deposit.userId}`} size="small" endIcon={<ArrowOutwardRounded />} sx={{ mt: 1, ml: -0.5 }}>
                View user
              </Button>}
            </Box>
            <Box>
              <Typography component="h3" variant="subtitle2" sx={{ mb: 1 }}>Payment evidence</Typography>
              {payment ? <Box component="dl">
                <Box><Box component="dt">Provider</Box><Box component="dd">{payment.provider}</Box></Box>
                <Box><Box component="dt">Collection status</Box><Box component="dd">{payment.status}</Box></Box>
                <Box><Box component="dt">Provider reference</Box><Box component="dd">{payment.providerReference ?? 'Unavailable'}</Box></Box>
                {payment.confirmedAt && <Box><Box component="dt">Collection confirmed</Box>
                  <Box component="dd">{dateFormat.format(new Date(payment.confirmedAt))}</Box></Box>}
                <Box><Box component="dt">Payment created</Box><Box component="dd">{dateFormat.format(new Date(payment.createdAt))}</Box></Box>
                <Box><Box component="dt">Last payment update</Box><Box component="dd">{dateFormat.format(new Date(payment.updatedAt))}</Box></Box>
                <Box><Box component="dt">Payment ID</Box><Box component="dd">{payment.paymentId}</Box></Box>
                {rehearsal && <Box><Box component="dt">Wallet credit reference</Box><Box component="dd">{payment.walletCreditReference}</Box></Box>}
                {payment.walletLedgerReference && <Box><Box component="dt">Wallet ledger entry</Box>
                  <Box component="dd">{payment.walletLedgerReference}</Box></Box>}
              </Box> : null}
              {(!payment || deposit.externalBankReference || deposit.proofFileUrl) && <Box component="dl">
                <Box><Box component="dt">Bank reference</Box><Box component="dd">{deposit.externalBankReference || 'Not provided'}</Box></Box>
                <Box><Box component="dt">Proof file reference</Box><Box component="dd">{deposit.proofFileUrl || 'Not provided'}</Box></Box>
              </Box>}
            </Box>
          </Box>
          {payment && showHistory && <Box>
            <PaymentHistory key={payment.paymentId} depositId={deposit.depositId}
              paymentId={payment.paymentId} reference={deposit.depositReference} />
          </Box>}
          {commands && <>
            {allowsDepositAction('payment', deposit, session) && <Stack spacing={1.5} alignItems="flex-start">
              <Alert severity="warning">Checking the original simulated payment can start the first Wallet credit
                of {formatAmount(deposit.pricing?.netAmount ?? deposit.amount, scale)} {deposit.currency} if payment is confirmed.
                This will not collect another payment.</Alert>
              <Button variant="contained" disabled={commands.actionsDisabled}
                onClick={commands.onCheckPayment}>Check payment status</Button>
            </Stack>}
            <DepositActions key={JSON.stringify([deposit.depositId, deposit.status, deposit.amount, deposit.createdByAdminId,
              deposit.recovery?.version])} deposit={deposit} session={session} disabled={commands.actionsDisabled} onAction={commands.onAction} />
            {deposit.recovery && hasDepositGrant('recover', session) && <DepositRecovery key={JSON.stringify([deposit.depositId, deposit.userId, deposit.depositReference,
              deposit.status, deposit.amount, deposit.currency, deposit.pricing, payment, deposit.recovery])}
              deposit={deposit} disabled={commands.actionsDisabled} onConfirm={commands.onRecover} />}
          </>}
        </>}
      </Stack>
    </Card>
  );
}

/** Restrict approval and rejection to manual funding. Wallet checks can apply to either source. */
function DepositActions({ deposit, session, disabled, onAction }: {
  deposit: Deposit; session?: AdminSession; disabled: boolean; onAction: SubmitAction;
}) {
  const [amount, setAmount] = useState(rehearsal ? deposit.amount : '');
  const [received, setReceived] = useState(rehearsal);
  const [rejecting, setRejecting] = useState(rehearsal);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const matchesDeposit = sameStoredAmount(deposit.amount, amount.trim());
  const canApprove = allowsDepositAction('approve', deposit, session);
  const canReject = allowsDepositAction('reject', deposit, session);

  /** Require the original deposit value even when that historical amount exceeds today's minor units. */
  function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canApprove && !disabled && matchesDeposit && received) onAction('approve', { confirmedAmount: amount.trim(), adminNote: note });
  }

  /** Require a nonblank rejection reason before sending the review decision. */
  function reject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (canReject && !disabled && reason.trim() && rejecting) onAction('reject', { rejectionReason: reason.trim() });
  }

  if (allowsDepositAction('check-credit', deposit, session)) {
    return <Stack spacing={1.5} alignItems="flex-start">
      <Typography variant="body2" color="text.secondary">
        Look up the original Wallet receipt. A match can complete this deposit. This check cannot send another credit.
      </Typography>
      <Button variant="contained" disabled={disabled} onClick={() => onAction('check-credit', {})}>
        {rehearsal ? 'Check credit status' : 'Check Wallet credit'}
      </Button>
    </Stack>;
  }
  const independence = !canApprove && deposit.paymentSource === 'MANUAL' && deposit.status === 'PENDING'
    && hasDepositGrant('approve', session) && !deposit.decidedByAdminId;
  if (!canApprove && !canReject && !independence) return null;

  return (
    <Box component="section" aria-label="Review actions">
      <Divider sx={{ mb: 2 }} />
      <Typography component="h3" variant="subtitle2" sx={{ mb: 1.25 }}>Review actions</Typography>
      {independence && <Alert severity="info" sx={{ mb: 2 }}>{deposit.createdByAdminId
        ? 'You created this deposit. A different administrator must approve it.'
        : 'Approval is unavailable because the original administrator is unknown.'}</Alert>}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: canApprove && canReject ? 'repeat(2, minmax(0, 1fr))' : 'minmax(0, 520px)' }, gap: 1.5 }}>
        {canApprove && <Stack component="form" onSubmit={approve} spacing={1.5} sx={{ p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
          <Typography fontWeight={700}>Approve deposit</Typography>
          <TextField required label="Confirmed amount" value={amount} onChange={event => {
            setAmount(event.target.value); setReceived(rehearsal);
          }} size="small" error={Boolean(amount) && !matchesDeposit} helperText={`Must match the recorded ${deposit.amount} ${deposit.currency}.`} slotProps={{ htmlInput: { inputMode: 'decimal' } }} disabled={disabled} />
          <TextField label="Admin note" value={note} onChange={(event) => setNote(event.target.value)} size="small" placeholder="Optional" disabled={disabled} />
          {!rehearsal && <FormControlLabel disabled={disabled || !matchesDeposit}
            control={<Checkbox checked={received} onChange={event => setReceived(event.target.checked)} />}
            label={`I verified receipt of ${deposit.amount} ${deposit.currency}. Approval can credit ${deposit.pricing?.netAmount ?? deposit.amount} ${deposit.currency} to this customer’s Wallet.`} />}
          <Button type="submit" variant="contained" disabled={disabled || !matchesDeposit || !received} sx={{ alignSelf: 'flex-start' }}>Approve and credit wallet</Button>
        </Stack>}
        {canReject && <Stack component="form" onSubmit={reject} spacing={1.5} sx={{ p: 2, border: '1px solid', borderColor: 'divider', borderRadius: 2 }}>
          <Typography fontWeight={700}>Reject deposit</Typography>
          <TextField required label="Rejection reason" value={reason} onChange={event => {
            setReason(event.target.value); setRejecting(rehearsal);
          }} size="small" multiline minRows={2} disabled={disabled} />
          {!rehearsal && <FormControlLabel disabled={disabled || !reason.trim()}
            control={<Checkbox checked={rejecting} onChange={event => setRejecting(event.target.checked)} />}
            label="I confirm rejection of this deposit without a Wallet credit." />}
          <Button type="submit" color="error" variant="outlined" disabled={disabled || !reason.trim() || !rejecting} sx={{ alignSelf: 'flex-start' }}>Reject deposit</Button>
        </Stack>}
      </Box>
    </Box>
  );
}
