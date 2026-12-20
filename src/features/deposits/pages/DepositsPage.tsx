import { currencyMetadataQuery } from '../../users-wallets/api/usersApi';
import { displayAmount } from '../../../shared/utils/matchAmount';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, Card, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { actOnDeposit, canCheckPayment, checkPayment, getDeposit, isDefinitiveFirstRejection, listDeposits, recoverDeposit } from '../api/depositsApi';
import type { DepositAction, DepositAttempt, DepositCommand, DepositOutcome, RecoveryOutcome } from '../api/depositsApi';
import DepositDetails from '../components/DepositDetails';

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
const statuses = ['PENDING', 'VERIFIED', 'CREDIT_PENDING', 'FAILED_REQUIRES_REVIEW', 'FAILED', 'REJECTED', 'COMPLETED', 'INITIATED'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Restore unfinished review decisions only. Legacy Wallet retries must never be resubmitted. */
function loadAttempt(): DepositAttempt | null {
  try { const raw = localStorage.getItem(STORAGE_KEY); const item: unknown = raw ? JSON.parse(raw) : null;
    if (item && typeof item === 'object' && 'depositId' in item && 'action' in item && 'key' in item && 'body' in item
      && (item.action === 'approve' || item.action === 'reject')) return item as DepositAttempt;
  } catch { /* Storage access may be unavailable. */ }
  return null;
}
/** Explain service or network failures without assuming whether a write committed. */
function message(error: unknown): string { return error instanceof Error ? error.message : 'The deposit request failed.'; }
/** Open the queue and optional deposit specified by the current URL. */
export default function DepositsPage() {
  const [params] = useSearchParams();
  const requestedStatus = params.get('status') ?? '';
  const requestedDeposit = params.get('depositId') ?? '';
  const initialStatus = statuses.includes(requestedStatus) ? requestedStatus : 'PENDING';
  const initialDeposit = uuid.test(requestedDeposit) ? requestedDeposit.toLowerCase() : '';
  return <DepositReview key={`${initialStatus}:${initialDeposit}`} initialStatus={initialStatus} initialDeposit={initialDeposit} />;
}

/** Keep manual decisions, explicit payment enquiries and Wallet checks separate under one busy state. */
function DepositReview({ initialStatus, initialDeposit }: { initialStatus: string; initialDeposit: string }) {
  const units = useQuery(currencyMetadataQuery).data?.minorUnits;
  const client = useQueryClient();
  const [status, setStatus] = useState(initialStatus);
  const [page, setPage] = useState(0);
  const [reference, setReference] = useState(initialDeposit);
  const [selected, setSelected] = useState<string | null>(initialDeposit || null);
  const [attempt, setAttempt] = useState<DepositAttempt | null>(loadAttempt);
  const recovering = useRef(false);
  const checkingPayment = useRef(false);
  const [checkedPayment, setCheckedPayment] = useState('');
  const [recovery, setRecovery] = useState<{ depositId: string; outcome: RecoveryOutcome; correlationId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<DepositOutcome | null>(null);
  const list = useQuery({queryKey: ['admin-deposits', status, page], queryFn: () => listDeposits(status, page), retry: false});
  const detail = useQuery({queryKey: ['admin-deposit', selected], queryFn: () => getDeposit(selected!), enabled: Boolean(selected), retry: false});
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
    if (busy) return;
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
    openDeposit(reference.trim().toLowerCase());
  }
  /** Retain interrupted manual review writes for exact replay. A credit check needs no stored request. */
  async function submit(value: DepositCommand) {
    if (value.action !== 'check-credit' && item?.paymentSource === 'PROVIDER') return;
    setBusy(true); setError(''); setResult(null); setRecovery(null); setCheckedPayment('');
    if (value.action !== 'check-credit') {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); setAttempt(value); }
      catch { setError('Could not save recovery details. No action was sent.'); setBusy(false); return; }
    }
    try {
      const outcome = await actOnDeposit(value);
      if (value.action !== 'check-credit') { localStorage.removeItem(STORAGE_KEY); setAttempt(null); }
      setSelected(value.depositId); setResult(outcome);
    } catch (error) {
      if (value.action === 'check-credit') {
        setError(message(error) + ' Refresh the deposit and check again if credit is still pending.');
      } else if (isDefinitiveFirstRejection(error, Boolean(attempt))) {
        localStorage.removeItem(STORAGE_KEY); setAttempt(null); setError(message(error));
      } else setError(`${message(error)} The outcome is uncertain. Review the latest deposit status.`);
    } finally {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['admin-deposits'] }),
        client.invalidateQueries({ queryKey: ['admin-deposit', value.depositId] }),
      ]);
      setBusy(false);
    }
  }
  const actionsDisabled = busy || Boolean(attempt) || detail.isFetching || detail.isError;

  /** One explicit provider enquiry can begin the first Wallet credit. Refresh by read after any outcome. */
  async function enquire() {
    if (!item || actionsDisabled || checkingPayment.current || !canCheckPayment(item)) return;
    checkingPayment.current = true;
    setBusy(true); setError(''); setCheckedPayment(''); setRecovery(null); setResult(null);
    try {
      const updated = await checkPayment(item);
      setCheckedPayment(updated.payment.status);
    } catch (failure) {
      setError(message(failure) + ' Review the latest deposit and payment history before checking again.');
    } finally {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['admin-deposits'] }),
        client.invalidateQueries({ queryKey: ['admin-deposit', item.depositId] }),
        client.invalidateQueries({ queryKey: ['deposit-payment-history', item.depositId] }),
        client.invalidateQueries({ queryKey: ['wallet-availability', item.userId] }),
        client.invalidateQueries({ queryKey: ['wallet-history', item.userId] }),
      ]);
      checkingPayment.current = false;
      setBusy(false);
    }
  }

  /** Clear stale enquiry feedback and reconcile a lost credit response through fresh reads. */
  async function recover(reason: string, confirmed: boolean) {
    if (!item || actionsDisabled || recovering.current) return;
    recovering.current = true;
    setBusy(true); setError(''); setResult(null); setRecovery(null); setCheckedPayment('');
    try {
      const response = await recoverDeposit(item, reason, confirmed);
      setRecovery({ ...response, depositId: item.depositId });
    } catch (failure) {
      setError(message(failure));
    } finally {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['admin-deposits'] }),
        client.invalidateQueries({ queryKey: ['admin-deposit', item.depositId] }),
        client.invalidateQueries({ queryKey: ['wallet-availability', item.userId] }),
        client.invalidateQueries({ queryKey: ['wallet-history', item.userId] }),
      ]);
      recovering.current = false;
      setBusy(false);
    }
  }

  /** Save and send a review action for the current record, using the supplied exact payload. */
  function act(action: DepositAction, body: DepositAttempt['body']) {
    if (!item || actionsDisabled) return;
    void submit(action === 'check-credit' ? { depositId: item.depositId, action }
      : { depositId: item.depositId, action, body, key: crypto.randomUUID() });
  }
  const reviewingAttempt = attempt && item?.depositId === attempt.depositId && !detail.isError && !detail.isFetching;
  const canAcknowledge = reviewingAttempt && (item.paymentSource === 'PROVIDER' || Object.hasOwn(outcomes, item.status));
  /** Only clear a saved decision after reading a record on which it is no longer applicable. */
  function acknowledgeCurrentState() {
    if (!canAcknowledge) return;
    try { localStorage.removeItem(STORAGE_KEY); setAttempt(null); setError(''); }
    catch { setError('Could not clear local recovery details.'); }
  }
  const actionFeedback = (attempt || error || result || recovery || busy || checkedPayment) && <Stack spacing={1}>
    {busy && recovering.current && <Alert severity="info">Checking the original credit with Wallet…</Alert>}
    {busy && checkingPayment.current && <Alert severity="info">Checking the original provider payment…</Alert>}
    {!busy && checkedPayment && item?.payment?.status === checkedPayment &&
      <Alert severity="info">Checked collection status · {checkedPayment}</Alert>}
    {attempt && <Alert severity="warning" sx={{ overflowWrap: 'anywhere' }}>
      {error && <Typography>{error}</Typography>}
      The {attempt.action === 'approve' ? 'approval' : 'rejection'} for {attempt.depositId} needs attention.
      {canAcknowledge ? ' Acknowledge the updated status to continue.' : ' Check the deposit status before resubmitting.'}
      <Stack direction="row" gap={0.5} flexWrap="wrap" sx={{ mt: 0.5 }}>
        <Button disabled={busy} onClick={() => { setReference(attempt.depositId); openDeposit(attempt.depositId); }}>Check deposit status</Button>
        {reviewingAttempt && item.paymentSource !== 'PROVIDER'
          && (item.status === 'PENDING' || (item.status === 'VERIFIED' && attempt.action === 'approve'))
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
    <Typography variant="h4" component="h1" fontWeight={750}>Deposits</Typography>
    <Typography color="text.secondary" sx={{mt: 1, mb: 3}}>Review deposits and their wallet credit status.</Typography>
    <Alert severity="info" sx={{mb:3}}>Verify manual payments before approval. Provider deposits use automatic verification. Check credit status only looks up the existing Wallet receipt.</Alert>
    {!selected && actionFeedback && <Box sx={{ mb: 3 }}>{actionFeedback}</Box>}
    <Card variant="outlined" sx={{p:3, mb:3}}><Typography variant="h6">Review queue</Typography>
      <Stack direction={{xs:'column', md:'row'}} spacing={2} sx={{mt:2}}><TextField select label="Status" value={status} onChange={e => {setStatus(e.target.value); setPage(0);}} sx={{minWidth:240}}>{statuses.map(s => <MenuItem key={s} value={s}>{s.replaceAll('_',' ')}</MenuItem>)}</TextField><Button onClick={() => void list.refetch()} disabled={list.isFetching}>Refresh</Button></Stack>
      <Box component="form" onSubmit={find} sx={{mt:2}}><Stack direction={{xs:'column', md:'row'}} spacing={2}><TextField fullWidth label="Deposit ID" value={reference} onChange={e=>setReference(e.target.value)} /><Button type="submit" disabled={busy || !reference.trim()}>Find deposit</Button></Stack></Box>
    </Card>
    <Card variant="outlined" sx={{mb:3}}>{list.isLoading && <Typography sx={{p:3}}>Loading deposits…</Typography>}{list.isError && <Alert severity="error">{message(list.error)} <Button onClick={() => void list.refetch()}>Retry</Button></Alert>}
      {list.isSuccess && <><TableContainer><Table aria-label="Deposits"><TableHead><TableRow>
        <TableCell>Reference</TableCell><TableCell>User</TableCell><TableCell>Amount</TableCell><TableCell>Source</TableCell>
        <TableCell>Deposit status</TableCell><TableCell>Created</TableCell><TableCell>Action</TableCell>
      </TableRow></TableHead><TableBody>{list.data.content.map(row => <TableRow key={row.depositId} selected={selected === row.depositId}>
        <TableCell>{row.depositReference}</TableCell><TableCell sx={{overflowWrap:'anywhere'}}>{row.userId}</TableCell>
        <TableCell>{displayAmount(row.amount, units?.[row.currency])} {row.currency}</TableCell>
        <TableCell>{row.payment ? 'Provider · Simulated' : 'Manual'}
          {row.payment && <Typography variant="body2" color="text.secondary">Collection · {row.payment.status}</Typography>}
          {row.payment?.reviewRequired && <Typography variant="body2" color="warning.main">Review required</Typography>}
        </TableCell>
        <TableCell>{row.status.replaceAll('_',' ')}</TableCell><TableCell>{new Date(row.createdAt).toLocaleString()}</TableCell>
        <TableCell><Button disabled={busy} onClick={() => openDeposit(row.depositId)} aria-label={`View deposit ${row.depositReference}`}>View</Button></TableCell>
      </TableRow>)}</TableBody></Table></TableContainer>
        {!list.data.content.length && <Typography sx={{p:3}}>No deposits in this queue.</Typography>}
        <Stack direction="row" alignItems="center" spacing={2} sx={{p:2}}><Button disabled={page===0 || list.isFetching} onClick={()=>setPage(page-1)}>Previous</Button><Typography>Page {page+1} · {list.data.totalElements} deposits</Typography><Button disabled={(page+1)*list.data.size >= list.data.totalElements || list.isFetching} onClick={()=>setPage(page+1)}>Next</Button></Stack></>}
    </Card>
    {selected && <Box ref={detailsRef} sx={{ scrollMarginTop: { xs: 80, md: 88 } }}>
      <DepositDetails deposit={item} scale={item && units?.[item.currency]} loading={detail.isLoading} refreshing={detail.isFetching}
        error={detail.isError ? message(detail.error) : undefined} actionFeedback={actionFeedback || null} actionsDisabled={actionsDisabled}
        onRefresh={() => void detail.refetch()} onAction={act} onRecover={recover} onCheckPayment={enquire} />
    </Box>}
  </Box>;
}
