import { rehearsal } from '../../../shared/fullAmount';
import { useAdminDenial, useAdminRead } from '../../../shared/http/AdminReadAccess';
import type { AdminSession } from '../../session/sessionApi';
import { walletGrants } from '../../users-wallets/api/usersApi';
import { feeCurrencies } from '../../fees/feeAmounts';
import { sameStoredAmount, type MinorUnits } from '../../../shared/utils/matchAmount';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, Card, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { actOnDeposit, allowsDepositAction, checkPayment, depositGrants, depositStatuses, DepositApiError, getDeposit,
  hasDepositGrant, isDefinitiveFirstRejection, listDeposits, recoverDeposit, validDecision } from '../api/depositsApi';
import type { DepositAction, DepositAttempt, DepositCommand, DepositOutcome, ManagementAction, RecoveryOutcome } from '../api/depositsApi';
import DepositDetails, { formatAmount } from '../components/DepositDetails';

const wideColumn = { display: { xs: 'none', md: 'table-cell' } };
const STORAGE_KEY = 'p2p-deposit-action-v1';
const outcomes = {
  CREDIT_PENDING: { severity: 'warning', text: 'Wallet credit is still unconfirmed. Check again later or investigate this deposit.' },
  COMPLETED: { severity: 'success', text: 'Wallet credit confirmed. The deposit is complete.' },
  FAILED_REQUIRES_REVIEW: { severity: 'warning', text: 'Wallet credit requires investigation. Review the deposit and Wallet records.' },
  REJECTED: { severity: 'info', text: 'Deposit rejected.' },
} as const;
const recoveryOutcomes = {
  COMPLETED: outcomes.COMPLETED,
  RECOVERY_PENDING: { severity: 'warning', text: 'Recovery pending. Check credit status before resuming.' },
  REQUIRES_REVIEW: { severity: 'warning', text: 'Wallet declined the credit. Correct the issue before trying recovery again.' },
  CONFLICT: { severity: 'error', text: 'Wallet evidence conflicts with this deposit. Investigate before proceeding.' },
} as const;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Keep unfinished decisions in this administrator's tab. Never import a rehearsal key into a session. */
function decisionStorage(session?: AdminSession) {
  if (session) return { store: sessionStorage, key: 'p2p-admin.deposit-decision.' + session.account.id };
  if (rehearsal) return { store: localStorage, key: STORAGE_KEY };
  throw new Error('Sign in before managing deposits.');
}

/** Refuse to replace an unreadable saved request. A later session may still need its original key. */
function loadAttempt(session?: AdminSession): DepositAttempt | null | 'unavailable' {
  try {
    const { store, key } = decisionStorage(session);
    const raw = store.getItem(key);
    if (raw === null) return null;
    const saved = JSON.parse(raw);
    return validDecision(saved) ? saved : 'unavailable';
  } catch { return 'unavailable'; }
}

/** Compare before writing or clearing, so a delayed result cannot retire a newer decision. */
function saveAttempt(session: AdminSession | undefined, previous: DepositAttempt | null, next: DepositAttempt | null) {
  const { store, key } = decisionStorage(session);
  if (store.getItem(key) !== (previous && JSON.stringify(previous))) throw new Error('Decision changed.');
  if (next) store.setItem(key, JSON.stringify(next));
  else store.removeItem(key);
}
/** Explain service or network failures without assuming whether a write committed. */
function message(error: unknown): string { return error instanceof Error ? error.message : 'The deposit request failed.'; }
type ReviewProps = { session?: AdminSession; canCreate?: boolean; units?: MinorUnits };

/** Bind each review to the current administrator and query selection. */
export default function DepositsPage({ session, canCreate, units = feeCurrencies?.minorUnits }: ReviewProps) {
  const [params] = useSearchParams();
  const requestedStatus = params.get('status') ?? '';
  const requestedDeposit = params.get('depositId') ?? '';
  const initialStatus = depositStatuses.includes(requestedStatus) ? requestedStatus : 'PENDING';
  const initialDeposit = uuid.test(requestedDeposit) ? requestedDeposit.toLowerCase() : '';
  return <DepositReview key={`${initialStatus}:${initialDeposit}`} initialStatus={initialStatus} initialDeposit={initialDeposit} session={session} units={units} canCreate={canCreate} />;
}

/** Keep creation separate from management. The session gate remounts this view on identity or grant changes. */
function DepositReview({ initialStatus, initialDeposit, units, canCreate, session }: ReviewProps & { initialStatus: string; initialDeposit: string }) {
  const client = useQueryClient();
  const [status, setStatus] = useState(initialStatus);
  const [page, setPage] = useState(0);
  const [reference, setReference] = useState(initialDeposit);
  const [selected, setSelected] = useState<string | null>(initialDeposit || null);
  const deny = useAdminDenial();
  const mayDecide = hasDepositGrant('approve', session) || hasDepositGrant('reject', session);
  const canManage = mayDecide || hasDepositGrant('payment', session) || hasDepositGrant('check-credit', session)
    || hasDepositGrant('recover', session);
  const [pending, setPending] = useState(() => mayDecide && typeof window !== 'undefined' ? loadAttempt(session) : null);
  const attempt = pending === 'unavailable' ? null : pending;
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  const [checkedPayment, setCheckedPayment] = useState('');
  const [recovery, setRecovery] = useState<{ depositId: string; outcome: RecoveryOutcome; correlationId: string } | null>(null);
  const [running, setRunning] = useState<ManagementAction | null>(null);
  const busy = running !== null;
  const [error, setError] = useState('');
  const [result, setResult] = useState<DepositOutcome | null>(null);
  const list = useAdminRead(depositGrants.records, ['admin-deposits', status, page],
    signal => listDeposits(status, page, signal));
  const detail = useAdminRead(depositGrants.records, ['admin-deposit', selected],
    signal => getDeposit(selected!, signal), Boolean(selected));
  const item = detail.isSuccess ? detail.data : undefined;
  const detailsRef = useRef<HTMLDivElement>(null);
  const lastFocusedId = useRef<string | null>(null);

  /** Bring the details below the queue into view and move keyboard focus to its heading. */
  function focusDetails() {
    detailsRef.current?.scrollIntoView({ block: 'start' });
    detailsRef.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }

  useEffect(() => {
    if (!selected) {
      lastFocusedId.current = null;
      return;
    }
    // Initial results and detail content can both move the panel down as they load.
    if (list.isLoading || detail.isLoading || lastFocusedId.current === selected) return;
    lastFocusedId.current = selected;
    focusDetails();
  }, [selected, list.isLoading, detail.isLoading]);

  /** Keep the current selection during a command and clear previous enquiry notices on navigation. */
  function openDeposit(id: string) {
    if (active.current) return;
    setRecovery(null);
    setCheckedPayment('');
    setError('');
    setResult(null);
    if (id === selected) {
      focusDetails();
      void detail.refetch();
    } else {
      setSelected(id || null);
    }
  }

  /** Look up a deposit by ID, including one no longer present in the current queue. */
  function find(event: FormEvent) {
    event.preventDefault();
    if (uuid.test(reference.trim())) openDeposit(reference.trim().toLowerCase());
  }

  /** Retire the previous record and any open history when moving to a different queue page. */
  function changePage(next: number) {
    if (active.current) return;
    setPage(next);
    setRecovery(null); setResult(null); setError(''); setCheckedPayment('');
    if (!rehearsal) {
      setSelected(null);
      setReference('');
    }
  }

  const reviewingAttempt = attempt && item?.depositId === attempt.depositId && !detail.isError && !detail.isFetching;
  const actionsDisabled = busy || Boolean(pending) || detail.isFetching || detail.isError;
  const retryAllowed = reviewingAttempt && allowsDepositAction(attempt.action, item, session)
    && (attempt.action !== 'approve' || sameStoredAmount(item.amount, attempt.body.confirmedAmount));

  /** Reconcile only authorized reads. Refreshes never repeat a decision, provider enquiry or Wallet command. */
  async function refreshEvidence(deposit: NonNullable<typeof item>, action: ManagementAction) {
    const reads: Promise<void>[] = [];
    /** Invalidate just the affected query family for the signed-in administrator. */
    function invalidate(permission: string, ...queryKey: string[]) {
      if (rehearsal || session?.permissions.includes(permission)) reads.push(client.invalidateQueries({ queryKey }));
    }
    invalidate(depositGrants.records, 'admin-deposits');
    invalidate(depositGrants.records, 'admin-deposit', deposit.depositId);
    if (deposit.payment) invalidate(depositGrants.history, 'deposit-payment-history', deposit.depositId);
    if (action !== 'reject') {
      invalidate(walletGrants.balances, 'wallet-availability', deposit.userId);
      invalidate(walletGrants.ledger, 'wallet-history', deposit.userId);
      invalidate('wallet.revenue.read', 'wallet-revenue');
    }
    await Promise.all(reads);
  }

  /** Send once. Keep uncertain decisions intact across navigation, logout and late replies. */
  async function submit(value: DepositCommand | { action: 'payment' } | { action: 'recover'; reason: string; confirmed: boolean }) {
    const retry = value === attempt;
    if (!item || active.current || (retry ? !retryAllowed : actionsDisabled)
        || !allowsDepositAction(value.action, item, session)) return;
    const decision = value.action === 'approve' || value.action === 'reject' ? value : null;
    if (decision) {
      try { saveAttempt(session, attempt, decision); setPending(decision); }
      catch { setError('Could not verify the saved decision. No action was sent. Reload this tab before continuing.'); return; }
    }
    const controller = active.current = new AbortController();
    const { signal } = controller;
    setRunning(value.action); setError(''); setResult(null); setRecovery(null); setCheckedPayment('');
    try {
      if (value.action === 'payment') {
        const updated = await checkPayment(item, session, signal);
        if (!signal.aborted) setCheckedPayment(updated.payment.status);
      } else if (value.action === 'recover') {
        const response = await recoverDeposit(item, value.reason, value.confirmed, session, signal);
        if (!signal.aborted) setRecovery({ ...response, depositId: item.depositId });
      } else {
        const outcome = await actOnDeposit(value, item, session, signal);
        if (signal.aborted) return;
        if (decision) { saveAttempt(session, decision, null); setPending(null); }
        setResult(outcome);
      }
    } catch (failure) {
      if (signal.aborted) return;
      if (failure instanceof DepositApiError && deny
          && (failure.status === 401 || failure.status === 403 || failure.code === 'SESSION_UNAVAILABLE')) {
        controller.abort(); deny(); return;
      }
      if (decision && isDefinitiveFirstRejection(failure, retry)) {
        try { saveAttempt(session, decision, null); setPending(null); }
        catch { setError('Could not clear the saved decision. Review the current record.'); return; }
        setError(message(failure));
      } else {
        const guidance = decision ? 'The decision is unconfirmed. Review the current deposit.'
          : value.action === 'payment' ? 'Review payment history and Wallet status before checking again.'
          : 'Refresh the deposit and check Wallet evidence before taking further action.';
        setError(message(failure) + ' ' + guidance);
      }
    } finally {
      if (!signal.aborted) await refreshEvidence(item, value.action);
      if (!signal.aborted) { active.current = null; setRunning(null); }
    }
  }

  /** Generate one key only for a new manual decision. An evidence check never carries a payload. */
  function act(action: DepositAction, body: DepositAttempt['body']) {
    if (!item || actionsDisabled) return;
    void submit(action === 'check-credit' ? { depositId: item.depositId, action }
      : { depositId: item.depositId, action, body, key: crypto.randomUUID() });
  }
  const canAcknowledge = reviewingAttempt && (item.paymentSource === 'PROVIDER' || Object.hasOwn(outcomes, item.status));
  /** Only clear a saved decision after reading a record on which it is no longer applicable. */
  function acknowledgeCurrentState() {
    if (!canAcknowledge || !attempt || active.current) return;
    try { saveAttempt(session, attempt, null); setPending(null); setError(''); }
    catch { setError('Could not clear local recovery details.'); }
  }
  const actionFeedback = (pending || error || result || recovery || busy || checkedPayment) && <Stack spacing={1}>
    {pending === 'unavailable' && <Alert severity="warning">Saved decisions could not be verified. Restore access to this tab’s storage before acting.</Alert>}
    {running === 'recover' && <Alert severity="info">Checking the original credit with Wallet…</Alert>}
    {running === 'payment' && <Alert severity="info">Checking the original provider payment…</Alert>}
    {!busy && checkedPayment && item?.payment?.status === checkedPayment &&
      <Alert severity="info">Checked collection status · {checkedPayment}</Alert>}
    {busy && running !== 'recover' && running !== 'payment' && <Alert severity="info">Checking the deposit outcome…</Alert>}
    {!busy && attempt && <Alert severity="warning" sx={{ overflowWrap: 'anywhere' }}>
      {error && <Typography>{error}</Typography>}
      The {attempt.action === 'approve' ? 'approval' : 'rejection'} for {attempt.depositId} needs attention.
      {canAcknowledge ? ' Acknowledge the updated status to continue.' : ' Check the deposit status before resubmitting.'}
      <Stack direction="row" gap={0.5} flexWrap="wrap" sx={{ mt: 0.5 }}>
        <Button disabled={busy} onClick={() => { setReference(attempt.depositId); openDeposit(attempt.depositId); }}>Check deposit status</Button>
        {retryAllowed
          && <Button disabled={busy} onClick={() => void submit(attempt)}>Retry same request</Button>}
        {canAcknowledge && <Button disabled={busy} onClick={acknowledgeCurrentState}>Acknowledge current state</Button>}
      </Stack>
    </Alert>}
    {error && !attempt && <Alert severity="error" sx={{ overflowWrap: 'anywhere' }}>{error}</Alert>}
    {recovery && recovery.depositId === selected && (recovery.outcome === 'COMPLETED' || item?.status !== 'COMPLETED') &&
      <Alert severity={recoveryOutcomes[recovery.outcome].severity} sx={{ overflowWrap: 'anywhere' }}>
        {recoveryOutcomes[recovery.outcome].text} Reference {recovery.correlationId}
      </Alert>}
    {result && (!item || item.status === result || detail.isError) && <Alert severity={outcomes[result].severity}>{outcomes[result].text}</Alert>}
  </Stack>;

  return <Box>
    <Stack direction="row" alignItems="center" justifyContent="space-between" flexWrap="wrap" gap={1}>
      <Typography variant="h4" component="h1" fontWeight={750}>Deposits</Typography>
      {canCreate && <Button variant="contained" component={Link} to="/deposits/new">Create deposit</Button>}
    </Stack>
    <Typography color="text.secondary" sx={{mt: 1, mb: 3}}>Review recorded payments and Wallet credit status.{!canManage && !canCreate && ' This view is read-only.'}</Typography>
    {rehearsal && <Alert severity="info" sx={{ mb: 3 }}>Verify manual payments before approval. Provider deposits use automatic verification.</Alert>}
    {!selected && actionFeedback && <Box sx={{ mb: 3 }}>{actionFeedback}</Box>}
    <Card variant="outlined" sx={{ p: { xs: 2, sm: 3 }, mb: 3 }}>
      <Typography variant="h6" component="h2">Review queue</Typography>
      <Stack direction="row" spacing={2} sx={{ mt: 2 }}>
        <TextField select label="Status" disabled={busy} value={status} onChange={event => {
          setStatus(event.target.value);
          changePage(0);
        }} sx={{ width: { xs: '100%', md: 240 }, minWidth: 0 }}>
          {depositStatuses.map(value => <MenuItem key={value} value={value}>{value.replaceAll('_', ' ')}</MenuItem>)}
        </TextField>
        <Button onClick={() => void list.refetch()} disabled={busy || list.isFetching}>Refresh</Button>
      </Stack>
      <Stack component="form" onSubmit={find} direction="row" spacing={2} sx={{ mt: 2 }}>
        <TextField fullWidth label="Deposit ID" value={reference} onChange={event => setReference(event.target.value)}
          error={!!reference.trim() && !uuid.test(reference.trim())}
          helperText={reference.trim() && !uuid.test(reference.trim()) ? 'Enter a complete deposit ID.' : undefined} />
        <Button type="submit" sx={{ whiteSpace: 'nowrap', alignSelf: 'center', flexShrink: 0 }}
          disabled={busy || !uuid.test(reference.trim())}>Find deposit</Button>
      </Stack>
    </Card>
    <Card variant="outlined" sx={{ mb: 3 }}>
      {list.isLoading && <Typography sx={{ p: 3 }}>Loading deposits…</Typography>}
      {list.isError && <Alert severity="error">
        {message(list.error)} <Button onClick={() => void list.refetch()}>Retry</Button>
      </Alert>}
      {list.isSuccess && <>
        <TableContainer>
          <Table aria-label="Deposits">
            <TableHead><TableRow>
              <TableCell>Reference</TableCell>
              <TableCell sx={wideColumn}>User</TableCell>
              <TableCell sx={wideColumn}>Amount</TableCell>
              <TableCell sx={wideColumn}>Source</TableCell>
              <TableCell sx={wideColumn}>Status</TableCell>
              <TableCell sx={wideColumn}>Created</TableCell>
              <TableCell align="right">Details</TableCell>
            </TableRow></TableHead>
            <TableBody>{list.data.content.map(row => {
              const amount = formatAmount(row.amount, units?.[row.currency]) + ' ' + row.currency;
              const source = row.payment ? 'Provider · Simulated' : 'Manual';
              const label = row.status.replaceAll('_', ' ');
              return <TableRow key={row.depositId} selected={selected === row.depositId}>
                <TableCell sx={{ overflowWrap: 'anywhere' }}>
                  <Typography variant="body2" fontWeight={600}>{row.depositReference}</Typography>
                  <Box sx={{ display: { md: 'none' }, mt: 0.5 }}>
                    <Typography variant="body2">{amount}</Typography>
                    <Typography variant="caption" color="text.secondary">{source} · {label}</Typography>
                    {row.payment?.reviewRequired && <Typography variant="body2" color="warning.main">Review required</Typography>}
                  </Box>
                </TableCell>
                <TableCell sx={{ ...wideColumn, minWidth: 150, overflowWrap: 'anywhere' }}>{row.userId}</TableCell>
                <TableCell sx={{ ...wideColumn, fontVariantNumeric: 'tabular-nums' }}>{amount}</TableCell>
                <TableCell sx={wideColumn}>
                  {source}
                  {row.payment && <Typography variant="body2" color="text.secondary">Collection · {row.payment.status}</Typography>}
                  {row.payment?.reviewRequired && <Typography variant="body2" color="warning.main">Review required</Typography>}
                </TableCell>
                <TableCell sx={wideColumn}>{label}</TableCell>
                <TableCell sx={wideColumn}>{new Date(row.createdAt).toLocaleString()}</TableCell>
                <TableCell align="right">
                  <Button disabled={busy} onClick={() => openDeposit(row.depositId)}
                    aria-label={`View deposit ${row.depositReference}`}>View</Button>
                </TableCell>
              </TableRow>;
            })}</TableBody>
          </Table>
        </TableContainer>
        {!list.data.content.length && <Typography sx={{ p: 3 }}>No deposits in this queue.</Typography>}
        <Stack direction="row" alignItems="center" spacing={{ xs: 0.5, sm: 2 }} sx={{ p: 2 }}>
          <Button disabled={busy || page === 0 || list.isFetching} onClick={() => changePage(page - 1)}>Previous</Button>
          <Typography variant="body2">Page {page + 1} · {list.data.totalElements} {list.data.totalElements === 1 ? 'deposit' : 'deposits'}</Typography>
          <Button disabled={busy || (page + 1) * list.data.size >= list.data.totalElements || list.isFetching}
            onClick={() => changePage(page + 1)}>Next</Button>
        </Stack>
      </>}
    </Card>
    {selected && <Box ref={detailsRef} sx={{ scrollMarginTop: { xs: 80, md: 88 } }}>
      <DepositDetails deposit={item} scale={item && units?.[item.currency]} loading={detail.isLoading} refreshing={detail.isFetching}
        error={detail.isError ? message(detail.error) : undefined} onRefresh={() => void detail.refetch()}
        commands={canManage ? { session, actionFeedback, actionsDisabled, onAction: act,
          onRecover: (reason, confirmed) => void submit({ action: 'recover', reason, confirmed }),
          onCheckPayment: () => void submit({ action: 'payment' }) } : undefined} />
    </Box>}
  </Box>;
}
