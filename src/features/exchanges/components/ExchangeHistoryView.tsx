import { type FormEvent, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Box, Button, Card, Chip, Divider, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import ParticipantFees from '../../fees/components/ParticipantFees';
import { getAdminExchange, searchAdminExchanges, type AdminExchange, type ExchangeFilters } from '../api/adminExchangesApi';
import { caseDate, readableCaseCode } from '../casePresentation';

const statuses = ['PENDING', 'PARTIALLY_SETTLED', 'UNMATCHED', 'REQUIRES_REVIEW', 'SETTLED'];

/** Show exchange search and details, opening a linked exchange by its batch ID when provided. */
export default function ExchangeHistoryView({ initialStatus, initialBatchId, onOpenCase }: {
  initialStatus: string; initialBatchId: string; onOpenCase: (matchId: string) => void;
}) {
  const defaultStatus = statuses.includes(initialStatus) ? initialStatus : '';
  const [userId, setUserId] = useState('');
  const [status, setStatus] = useState(defaultStatus);
  const [reference, setReference] = useState(initialBatchId);
  const [filters, setFilters] = useState<ExchangeFilters>({ page: 0, size: 20, status: defaultStatus || undefined });
  const [selected, setSelected] = useState<string | null>(initialBatchId || null);
  const list = useQuery({ queryKey: ['admin-exchanges', filters], queryFn: () => searchAdminExchanges(filters), retry: false });
  const detail = useQuery({ queryKey: ['admin-exchange', selected], queryFn: () => getAdminExchange(selected!), enabled: !!selected, retry: false });

  /** Apply exact filters and refresh when the operator repeats the same search. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSelected(null);
    const next = { userId: userId.trim() || undefined, status: status || undefined, page: 0, size: 20 };
    if (filters.userId === next.userId && filters.status === next.status && (filters.page ?? 0) === 0) {
      void list.refetch();
    } else {
      setFilters(next);
    }
  }

  /** Open the original exchange by reference separately from the current results. */
  function findReference(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const requested = reference.trim() || null;
    if (requested === selected) void detail.refetch();
    else setSelected(requested);
  }

  return <Stack spacing={2.5}>
    <Card variant="outlined" sx={{ p: 2.5 }}>
      <Typography variant="h6" component="h2">Find exchanges</Typography>
      <Box component="form" onSubmit={submit} sx={{ mt: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5}>
          <TextField label="User ID" value={userId} onChange={event => setUserId(event.target.value)} size="small" fullWidth />
          <TextField select label="Status" value={status} onChange={event => setStatus(event.target.value)} size="small" sx={{ minWidth: 200 }}>
            <MenuItem value="">All statuses</MenuItem>
            {statuses.map(value => <MenuItem key={value} value={value}>{readableCaseCode(value)}</MenuItem>)}
          </TextField>
          <Button type="submit" variant="contained">Search</Button>
        </Stack>
      </Box>
      <Box component="form" onSubmit={findReference} sx={{ mt: 1.5 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5}>
          <TextField label="Exchange ID" value={reference} onChange={event => setReference(event.target.value)} size="small" fullWidth />
          <Button type="submit" variant="outlined" disabled={!reference.trim()} sx={{ flexShrink: 0 }}>Find exchange</Button>
        </Stack>
      </Box>
    </Card>

    <Card variant="outlined">
      <Typography variant="h6" component="h2" sx={{ p: 2.5 }}>Exchanges</Typography>
      {list.isFetching && <Box sx={{ px: 2.5, pb: 2 }}><LoadingStatus label="Loading exchanges…" /></Box>}
      {list.isError && <Alert severity="error" sx={{ mx: 2.5, mb: 2 }}
        action={<Button color="inherit" onClick={() => void list.refetch()}>Retry</Button>}>
        {list.error instanceof Error ? list.error.message : 'Unable to load exchanges.'}
      </Alert>}
      {list.isSuccess && <>
        {list.data.content.length === 0 ? <Typography color="text.secondary" sx={{ px: 2.5, pb: 2 }}>No exchanges found.</Typography> :
          <TableContainer><Table aria-label="Exchange history results" sx={{ minWidth: 670 }}>
            <TableHead><TableRow>{['Exchange', 'User', 'Status', 'Created', 'Action'].map(label => <TableCell key={label} scope="col">{label}</TableCell>)}</TableRow></TableHead>
            <TableBody>{list.data.content.map(row => <TableRow key={row.batchId} selected={selected === row.batchId}>
              <TableCell component="th" scope="row" sx={{ overflowWrap: 'anywhere' }}>{row.batchId}</TableCell>
              <TableCell sx={{ overflowWrap: 'anywhere' }}>{row.userId}</TableCell>
              <TableCell><Chip size="small" label={readableCaseCode(row.status)} /></TableCell>
              <TableCell>{caseDate(row.createdAt)}</TableCell>
              <TableCell><Button aria-label={`View exchange ${row.batchId}`} onClick={() => setSelected(row.batchId)}>View</Button></TableCell>
            </TableRow>)}</TableBody>
          </Table></TableContainer>}
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ p: 2, flexWrap: 'wrap' }}>
          <Button disabled={list.data.page === 0 || list.isFetching} onClick={() => setFilters({ ...filters, page: list.data.page - 1 })}>Previous</Button>
          <Typography variant="body2">Page {list.data.page + 1} of {Math.max(list.data.totalPages, 1)} · {list.data.totalElements} exchanges</Typography>
          <Button disabled={list.data.page + 1 >= list.data.totalPages || list.isFetching} onClick={() => setFilters({ ...filters, page: list.data.page + 1 })}>Next</Button>
        </Stack>
      </>}
    </Card>

    {selected && <Card component="section" aria-label="Exchange details" variant="outlined" sx={{ p: 2.5 }}>
      <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={{ mb: 1.5 }}>
        <Typography variant="h6" component="h2">Exchange details</Typography>
        <Button variant="outlined" disabled={detail.isFetching} onClick={() => void detail.refetch()}>Refresh status</Button>
      </Stack>
      {detail.isFetching && <LoadingStatus label="Loading exchange…" />}
      {detail.isError && <Alert severity="error" action={<Button color="inherit" onClick={() => void detail.refetch()}>Retry</Button>}>
        {detail.error instanceof Error ? detail.error.message : 'Unable to load the exchange.'}
      </Alert>}
      {detail.isSuccess && <HistoricalExchange exchange={detail.data} onOpenCase={onOpenCase} />}
    </Card>}
  </Stack>;
}

/** Show original quote coverage and leg totals and link held legs to their case evidence. */
function HistoricalExchange({ exchange, onOpenCase }: { exchange: AdminExchange; onOpenCase: (matchId: string) => void }) {
  return <Stack spacing={1.3}>
    <Typography sx={{ overflowWrap: 'anywhere' }}>Exchange: {exchange.batchId}</Typography>
    <Typography sx={{ overflowWrap: 'anywhere' }}>User: {exchange.userId}</Typography>
    <Typography>Status: <strong>{readableCaseCode(exchange.status)}</strong></Typography>
    {exchange.requestedSourceAmount != null && <Typography>
      Original request: {exchange.requestedSourceAmount} {exchange.sourceCurrency} · Quoted: {exchange.quotedSourceAmount} {exchange.sourceCurrency} · Unmatched: {exchange.unallocatedSourceAmount} {exchange.sourceCurrency}
    </Typography>}
    <Typography>
      Settlement target: {exchange.requestedAmount} {exchange.targetCurrency} · Settled: {exchange.allocatedAmount} {exchange.targetCurrency} · Remaining: {exchange.remainingAmount} {exchange.targetCurrency}
    </Typography>
    {exchange.legs?.map((leg, index) => <Box key={leg.matchId}>
      <Divider sx={{ mb: 1.5 }} />
      <Typography fontWeight={700}>Leg {index + 1} · {readableCaseCode(leg.status)}</Typography>
      <Typography sx={{ overflowWrap: 'anywhere' }}>Match: {leg.matchId}</Typography>
      <Typography sx={{ overflowWrap: 'anywhere' }}>Offer: {leg.offerId}</Typography>
      <Typography>Send: {leg.counterAmount} {exchange.sourceCurrency} · Receive: {leg.matchedAmount} {exchange.targetCurrency} · Rate: {leg.rate}</Typography>
      <Typography sx={{ overflowWrap: 'anywhere' }}>Transaction: {leg.transactionId ?? 'Unavailable'}</Typography>
      {(leg.status === 'REQUIRES_REVIEW' || leg.status === 'DISPATCH_PENDING') && <Button size="small"
        aria-label={'Open case for match ' + leg.matchId} onClick={() => onOpenCase(leg.matchId)}>
        Open case
      </Button>}
      {leg.transactionId && <ParticipantFees transactionId={leg.transactionId} />}
    </Box>)}
  </Stack>;
}
