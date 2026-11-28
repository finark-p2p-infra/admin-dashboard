import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, Card, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { actOnDeposit, getDeposit, isDefinitiveFirstRejection, listDeposits } from '../api/depositsApi';
import type { Deposit, DepositAction, DepositAttempt } from '../api/depositsApi';

const STORAGE_KEY = 'p2p-deposit-action-v1';
const statuses = ['PENDING', 'VERIFIED', 'CREDIT_PENDING', 'FAILED_REQUIRES_REVIEW', 'FAILED', 'REJECTED', 'COMPLETED', 'INITIATED'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Restore an unfinished request so its original idempotency key can be reused. */
function loadAttempt(): DepositAttempt | null {
  try { const raw = localStorage.getItem(STORAGE_KEY); const item: unknown = raw ? JSON.parse(raw) : null;
    if (item && typeof item === 'object' && 'depositId' in item && 'action' in item && 'key' in item && 'body' in item) return item as DepositAttempt;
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

/** Manage review and wallet-credit recovery for the initial queue and optional deposit. */
function DepositReview({ initialStatus, initialDeposit }: { initialStatus: string; initialDeposit: string }) {
  const [status, setStatus] = useState(initialStatus);
  const [page, setPage] = useState(0);
  const [reference, setReference] = useState(initialDeposit);
  const [selected, setSelected] = useState<string | null>(initialDeposit || null);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('');
  const [attempt, setAttempt] = useState<DepositAttempt | null>(loadAttempt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const list = useQuery({queryKey: ['admin-deposits', status, page], queryFn: () => listDeposits(status, page), retry: false});
  const detail = useQuery({queryKey: ['admin-deposit', selected], queryFn: () => getDeposit(selected!), enabled: Boolean(selected), retry: false});
  const item = detail.data;

  /** Select a record and initialise the approval amount from its unrounded service value. */
  function select(value: Deposit) { setSelected(value.depositId); setAmount(value.amount); setNote(''); setReason(''); setError(''); setResult(''); }
  /** Look up a deposit by ID, including one no longer present in the current queue. */
  function find(event: FormEvent) { event.preventDefault(); setError(''); const id = reference.trim(); if (id === selected) void detail.refetch(); else { setSelected(id || null); setAmount(''); } }
  /** Save the action before sending so an interrupted write can be replayed unchanged. */
  async function submit(value: DepositAttempt) {
    setBusy(true); setError(''); setResult('');
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(value)); setAttempt(value); }
    catch { setError('Could not save recovery details. No action was sent.'); setBusy(false); return; }
    try {
      await actOnDeposit(value);
      localStorage.removeItem(STORAGE_KEY); setAttempt(null);
      setSelected(value.depositId); setResult('Request received. Check the current deposit status below.');
    } catch (error) {
      // A first-attempt client rejection is definitive; after an earlier timeout,
      // even a rejection cannot prove whether the prior attempt was committed.
      if (isDefinitiveFirstRejection(error, Boolean(attempt))) {
        localStorage.removeItem(STORAGE_KEY); setAttempt(null); setError(message(error));
      } else setError(`${message(error)} The outcome may be unknown. Check the deposit status and retry the same request if appropriate.`);
    }
    finally { await Promise.all([list.refetch(), selected === value.depositId ? detail.refetch() : Promise.resolve()]); setBusy(false); }
  }
  /** Create a stable action identity after the operator reviews the selected record. */
  function act(action: DepositAction) {
    if (!item || busy || attempt) return;
    const body = action === 'approve' ? {confirmedAmount: amount || item.amount, adminNote: note} : action === 'reject' ? {rejectionReason: reason.trim()} : {};
    void submit({depositId: item.depositId, action, body, key: crypto.randomUUID()});
  }
  /** Clear an uncertain request only after a fresh service state has moved past initial review. */
  function acknowledgeCurrentState() {
    if (!attempt || !item || item.depositId !== attempt.depositId || detail.isError || detail.isFetching
      || !['CREDIT_PENDING', 'COMPLETED', 'REJECTED', 'FAILED_REQUIRES_REVIEW'].includes(item.status)) return;
    try { localStorage.removeItem(STORAGE_KEY); setAttempt(null); setError(''); }
    catch { setError('Could not clear local recovery details.'); }
  }
  return <Box>
    <Typography variant="h4" component="h1" fontWeight={750}>Deposits</Typography>
    <Typography color="text.secondary" sx={{mt: 1, mb: 3}}>Review deposits and their wallet credit status.</Typography>
    <Alert severity="info" sx={{mb:3}}>Verify the bank payment before approving. Approval starts wallet credit; a pending or uncertain response is not proof that credit failed.</Alert>
    {attempt && <Alert severity="warning" sx={{mb:3}}>A {attempt.action} request for {attempt.depositId} needs attention. Check its status before retrying. <Button disabled={busy} onClick={() => {setSelected(attempt.depositId); setReference(attempt.depositId); if (selected === attempt.depositId) void detail.refetch();}}>Check status</Button> <Button disabled={busy} onClick={() => void submit(attempt)}>Retry same request</Button>{item?.depositId === attempt.depositId && ['CREDIT_PENDING', 'COMPLETED', 'REJECTED', 'FAILED_REQUIRES_REVIEW'].includes(item.status) && <Button disabled={busy || detail.isError || detail.isFetching} onClick={acknowledgeCurrentState}>Acknowledge current state</Button>}</Alert>}
    {error && <Alert severity="error" sx={{mb:2}}>{error}</Alert>}{result && <Alert severity="success" sx={{mb:2}}>{result}</Alert>}
    <Card variant="outlined" sx={{p:3, mb:3}}><Typography variant="h6">Review queue</Typography>
      <Stack direction={{xs:'column', md:'row'}} spacing={2} sx={{mt:2}}><TextField select label="Status" value={status} onChange={e => {setStatus(e.target.value); setPage(0);}} sx={{minWidth:240}}>{statuses.map(s => <MenuItem key={s} value={s}>{s.replaceAll('_',' ')}</MenuItem>)}</TextField><Button onClick={() => void list.refetch()} disabled={list.isFetching}>Refresh</Button></Stack>
      <Box component="form" onSubmit={find} sx={{mt:2}}><Stack direction={{xs:'column', md:'row'}} spacing={2}><TextField fullWidth label="Deposit ID" value={reference} onChange={e=>setReference(e.target.value)} /><Button type="submit" disabled={!reference.trim()}>Find deposit</Button></Stack></Box>
    </Card>
    <Card variant="outlined" sx={{mb:3}}>{list.isLoading && <Typography sx={{p:3}}>Loading deposits…</Typography>}{list.isError && <Alert severity="error">{message(list.error)} <Button onClick={() => void list.refetch()}>Retry</Button></Alert>}
      {list.data && <><TableContainer><Table aria-label="Deposits"><TableHead><TableRow><TableCell>Reference</TableCell><TableCell>User</TableCell><TableCell>Amount</TableCell><TableCell>Status</TableCell><TableCell>Created</TableCell><TableCell>Action</TableCell></TableRow></TableHead><TableBody>{list.data.content.map(row => <TableRow key={row.depositId} selected={selected === row.depositId}><TableCell>{row.depositReference}</TableCell><TableCell sx={{overflowWrap:'anywhere'}}>{row.userId}</TableCell><TableCell>{row.amount} {row.currency}</TableCell><TableCell>{row.status.replaceAll('_',' ')}</TableCell><TableCell>{new Date(row.createdAt).toLocaleString()}</TableCell><TableCell><Button onClick={()=>select(row)}>View</Button></TableCell></TableRow>)}</TableBody></Table></TableContainer>
        {!list.data.content.length && <Typography sx={{p:3}}>No deposits in this queue.</Typography>}
        <Stack direction="row" alignItems="center" spacing={2} sx={{p:2}}><Button disabled={page===0 || list.isFetching} onClick={()=>setPage(page-1)}>Previous</Button><Typography>Page {page+1} · {list.data.totalElements} deposits</Typography><Button disabled={(page+1)*list.data.size >= list.data.totalElements || list.isFetching} onClick={()=>setPage(page+1)}>Next</Button></Stack></>}
    </Card>
    {selected && <Card variant="outlined" sx={{p:3}}><Typography variant="h6">Deposit details</Typography>{detail.isLoading && <Typography>Loading…</Typography>}{detail.isError && <Alert severity="error">{message(detail.error)} <Button onClick={()=>void detail.refetch()}>Retry</Button></Alert>}
      {item && <Stack spacing={1.5} sx={{mt:2}}><Typography>Deposit: {item.depositId}</Typography><Typography>Reference: {item.depositReference}</Typography><Typography>User: {item.userId}</Typography><Typography>Bank reference: {item.externalBankReference || 'Not provided'}</Typography><Typography>Amount: {item.amount} {item.currency}</Typography><Typography>Status: {item.status.replaceAll('_',' ')}</Typography>
        {item.proofFileUrl && <Typography sx={{overflowWrap:'anywhere'}}>Proof file reference: {item.proofFileUrl}</Typography>}
        {item.status === 'FAILED_REQUIRES_REVIEW' && <Alert severity="warning">This credit requires investigation. Automatic retry is unavailable.</Alert>}
        {(item.status === 'PENDING' || item.status === 'VERIFIED') && <><TextField label="Confirmed amount" value={amount || item.amount} onChange={e=>setAmount(e.target.value)} helperText="Must match the deposit amount exactly."/><TextField label="Admin note" value={note} onChange={e=>setNote(e.target.value)} /><Button variant="contained" disabled={busy || Boolean(attempt) || detail.isFetching || detail.isError || !(amount || item.amount).trim()} onClick={()=>act('approve')}>Approve and credit wallet</Button></>}
        {item.status === 'PENDING' && <><TextField label="Rejection reason" value={reason} onChange={e=>setReason(e.target.value)} /><Button variant="outlined" disabled={busy || Boolean(attempt) || detail.isFetching || detail.isError || !reason.trim()} onClick={()=>act('reject')}>Reject deposit</Button></>}
        {item.status === 'CREDIT_PENDING' && <Button variant="contained" disabled={busy || Boolean(attempt) || detail.isFetching || detail.isError} onClick={()=>act('wallet-credit/retry')}>Retry wallet credit</Button>}
        <Button disabled={detail.isFetching} onClick={()=>void detail.refetch()}>Refresh status</Button>
      </Stack>}</Card>}
  </Box>;
}
