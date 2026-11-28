import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, Card, Chip, Divider, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { getAdminExchange, resumeAdminExchange, searchAdminExchanges } from '../api/adminExchangesApi';
import type { AdminExchange, ExchangeFilters } from '../api/adminExchangesApi';
import ParticipantFees from '../../fees/components/ParticipantFees';

const statuses = ['PENDING', 'PARTIALLY_SETTLED', 'UNMATCHED', 'REQUIRES_REVIEW', 'SETTLED'];
/** Format the current service timestamp in the operator's local timezone. */
function date(value: string) { return new Date(value).toLocaleString(); }
/** Provide readable error text without losing a useful service error. */
function message(error: unknown) { return error instanceof Error ? error.message : 'Unable to load exchanges.'; }
/** Open the exchange queue with the optional status supplied by the current URL. */
export default function NeedsReviewPage() {
  const [params] = useSearchParams();
  const requestedStatus = params.get('status') ?? '';
  const initialStatus = statuses.includes(requestedStatus) ? requestedStatus : '';
  return <ExchangeReview key={initialStatus} initialStatus={initialStatus} />;
}

/** Search durable exchanges starting with the supplied status and safely resume pending legs. */
function ExchangeReview({ initialStatus }: { initialStatus: string }) {
  const [userId, setUserId] = useState('');
  const [status, setStatus] = useState(initialStatus);
  const [reference, setReference] = useState('');
  const [filters, setFilters] = useState<ExchangeFilters>({ page: 0, size: 20, status: initialStatus || undefined });
  const [selected, setSelected] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const list = useQuery({ queryKey: ['admin-exchanges', filters], queryFn: () => searchAdminExchanges(filters), retry: false });
  const detail = useQuery({ queryKey: ['admin-exchange', selected], queryFn: () => getAdminExchange(selected!), enabled: !!selected, retry: false });

  /** Apply search filters and clear any selected result from the old search. */
  function submit(event: FormEvent) {
    event.preventDefault(); setSelected(null); setActionError('');
    const next = { userId: userId.trim() || undefined, status: status || undefined, page: 0, size: 20 };
    // A repeated search uses the same query key and otherwise would not reload current statuses.
    if (filters.userId === next.userId && filters.status === next.status && (filters.page ?? 0) === 0) {
      void list.refetch();
    } else {
      setFilters(next);
    }
  }
  /** Search a specific exchange independently of the current page and filters. */
  function findReference(event: FormEvent) {
    event.preventDefault(); setActionError('');
    if (reference.trim() === selected) void detail.refetch(); else setSelected(reference.trim() || null);
  }
  /** Resume the same durable exchange, then refresh the queue and detailed status. */
  async function resume(item: AdminExchange) {
    if (item.status !== 'PENDING' || busy) return;
    setBusy(true); setActionError('');
    try { await resumeAdminExchange(item.batchId); }
    catch (error) { setActionError(`${message(error)} Refresh the status before taking further action.`); }
    finally { await Promise.all([detail.refetch(), list.refetch()]); setBusy(false); }
  }
  const item = detail.data;
  return <Box>
    <Typography variant="h4" component="h1" fontWeight={750}>Needs Review</Typography>
    <Typography color="text.secondary" sx={{ mt: 1, mb: 3 }}>Find exchanges, inspect each settlement leg and safely resume pending work.</Typography>
    <Alert severity="info" sx={{ mb: 3 }}>Exchange statuses reflect durable service records. A completed quote may still leave part of the original requested amount unmatched. Review-required cases need investigation.</Alert>
    <Card variant="outlined" sx={{ p: 3, mb: 3 }}>
      <Typography variant="h6" component="h2">Find exchanges</Typography>
      <Box component="form" onSubmit={submit} sx={{ mt: 2 }}><Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
        <TextField label="User ID" value={userId} onChange={e => setUserId(e.target.value)} fullWidth />
        <TextField select label="Status" value={status} onChange={e => setStatus(e.target.value)} sx={{ minWidth: 210 }}>
          <MenuItem value="">All statuses</MenuItem>{statuses.map(value => <MenuItem key={value} value={value}>{value.replaceAll('_', ' ')}</MenuItem>)}
        </TextField><Button type="submit" variant="contained">Search</Button>
      </Stack></Box>
      <Box component="form" onSubmit={findReference} sx={{ mt: 2 }}><Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
        <TextField label="Exchange ID" value={reference} onChange={e => setReference(e.target.value)} fullWidth />
        <Button type="submit" variant="outlined" disabled={!reference.trim()}>Find exchange</Button>
      </Stack></Box>
    </Card>
    <Card variant="outlined" sx={{ mb: 3 }}>
      <Box sx={{ p: 3 }}><Typography variant="h6" component="h2">Exchanges</Typography><Typography variant="body2" color="text.secondary">Filter by status to focus on pending, partial, unmatched, or investigation-required cases.</Typography></Box>
      {list.isLoading && <Typography sx={{ px: 3, pb: 2 }}>Loading exchanges…</Typography>}
      {list.isError && <Alert severity="error" sx={{ mx: 3, mb: 2 }}>{message(list.error)} <Button onClick={() => void list.refetch()}>Retry</Button></Alert>}
      {list.data && <><TableContainer><Table aria-label="Exchange review results"><TableHead><TableRow><TableCell>Exchange</TableCell><TableCell>User</TableCell><TableCell>Status</TableCell><TableCell>Created</TableCell><TableCell>Action</TableCell></TableRow></TableHead>
        <TableBody>{list.data.content.map(row => <TableRow key={row.batchId} selected={selected === row.batchId}><TableCell sx={{ overflowWrap: 'anywhere' }}>{row.batchId}</TableCell><TableCell sx={{ overflowWrap: 'anywhere' }}>{row.userId}</TableCell><TableCell><Chip size="small" label={row.status.replaceAll('_', ' ')} /></TableCell><TableCell>{date(row.createdAt)}</TableCell><TableCell><Button onClick={() => { setSelected(row.batchId); setActionError(''); }}>View</Button></TableCell></TableRow>)}</TableBody></Table></TableContainer>
        {!list.data.content.length && <Typography color="text.secondary" sx={{ p: 3 }}>No exchanges found.</Typography>}
        <Stack direction="row" spacing={2} alignItems="center" sx={{ p: 2 }}><Button disabled={!list.data.page || list.isFetching} onClick={() => setFilters({ ...filters, page: list.data!.page - 1 })}>Previous</Button><Typography>Page {list.data.page + 1} of {Math.max(list.data.totalPages, 1)} · {list.data.totalElements} exchanges</Typography><Button disabled={list.data.page + 1 >= list.data.totalPages || list.isFetching} onClick={() => setFilters({ ...filters, page: list.data!.page + 1 })}>Next</Button></Stack></>}
    </Card>
    {selected && <Card component="section" variant="outlined" sx={{ p: 3 }}><Typography variant="h6" component="h2">Exchange details</Typography>
      {detail.isLoading && <Typography sx={{ mt: 2 }}>Loading exchange…</Typography>}
      {detail.isError && <Alert severity="error" sx={{ mt: 2 }}>{message(detail.error)} <Button onClick={() => void detail.refetch()}>Retry</Button></Alert>}
      {actionError && <Alert severity="warning" sx={{ mt: 2 }}>{actionError}</Alert>}
      {item && <Stack spacing={1.3} sx={{ mt: 2 }}>
        <Typography sx={{ overflowWrap: 'anywhere' }}>Exchange: {item.batchId}</Typography><Typography sx={{ overflowWrap: 'anywhere' }}>User: {item.userId}</Typography>
        <Typography>Status: <strong>{item.status.replaceAll('_', ' ')}</strong></Typography>
        {item.requestedSourceAmount != null && <Typography>Original request: {item.requestedSourceAmount} {item.sourceCurrency} · Quoted: {item.quotedSourceAmount} {item.sourceCurrency} · Unmatched: {item.unallocatedSourceAmount} {item.sourceCurrency}</Typography>}
        <Typography>Quoted settlement target: {item.requestedAmount} {item.targetCurrency} · Settled: {item.allocatedAmount} {item.targetCurrency} · Remaining: {item.remainingAmount} {item.targetCurrency}</Typography>
        {item.status === 'REQUIRES_REVIEW' && <Alert severity="warning">This exchange requires investigation. Automatic resume is unavailable.</Alert>}
        {item.legs?.map((leg, index) => <Box key={leg.matchId}><Divider sx={{ mb: 1.5 }} /><Typography fontWeight={700}>Leg {index + 1} · {leg.status.replaceAll('_', ' ')}</Typography><Typography sx={{ overflowWrap: 'anywhere' }}>Offer: {leg.offerId}</Typography><Typography>Send: {leg.counterAmount} {item.sourceCurrency} · Receive: {leg.matchedAmount} {item.targetCurrency} · Rate: {leg.rate}</Typography><Typography sx={{ overflowWrap: 'anywhere' }}>Transaction: {leg.transactionId ?? 'Not yet created'}</Typography>{leg.transactionId && <ParticipantFees transactionId={leg.transactionId} />}</Box>)}
        <Stack direction="row" spacing={1} flexWrap="wrap"><Button variant="outlined" disabled={busy || detail.isFetching} onClick={() => void detail.refetch()}>Refresh status</Button>{item.status === 'PENDING' && <Button variant="contained" disabled={busy || detail.isFetching || detail.isError} onClick={() => void resume(item)}>{busy ? 'Resuming…' : 'Resume pending exchange'}</Button>}</Stack>
      </Stack>}
    </Card>}
  </Box>;
}
