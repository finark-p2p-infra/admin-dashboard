import { type FormEvent, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Box, Button, Card, Chip, Divider, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import ParticipantFees from '../../fees/components/ParticipantFees';
import { exchangeResolutions, getAdminExchange, searchAdminExchanges, type AdminExchange, type ExchangeFilters } from '../api/adminExchangesApi';
import { resumeExchangeConfirmation, savedExchangeConfirmations } from '../api/exchangeConfirmations';
import { caseDate, readableCaseCode } from '../casePresentation';

/** Filter by current outcome and offer confirmation replay only for pending executions with an open queue. */
export default function ExchangeHistoryView({ initialStatus, initialReference, onOpenCase }: {
  initialStatus: string; initialReference: string; onOpenCase: (matchId: string) => void;
}) {
  const queryClient = useQueryClient();
  const defaultStatus = exchangeResolutions.find(value => value === initialStatus) ?? '';
  const defaultReference = initialReference.trim().toLowerCase();
  const [userId, setUserId] = useState('');
  const [status, setStatus] = useState<string>(defaultStatus);
  const [reference, setReference] = useState(defaultReference);
  const [filters, setFilters] = useState<ExchangeFilters>({ page: 0, size: 20, status: defaultStatus || undefined });
  const [selectedReference, setSelectedReference] = useState<string | null>(defaultReference || null);
  const confirmations = savedExchangeConfirmations();
  const savedQuote = confirmations.find(item => item.quoteId.toLowerCase() === selectedReference);
  const unknownQuotes = confirmations.filter(item => !item.batchId);
  const selectedBatchId = savedQuote ? savedQuote.batchId?.toLowerCase() ?? null : selectedReference;
  const list = useQuery({ queryKey: ['admin-exchanges', filters], queryFn: () => searchAdminExchanges(filters), retry: false });
  const detail = useQuery({ queryKey: ['admin-exchange', selectedBatchId], queryFn: () => getAdminExchange(selectedBatchId!),
    enabled: !!selectedBatchId, retry: false });
  const exchange = detail.isSuccess ? detail.data : undefined;
  // A settlement status means the queue is closed, even if another leg is still pending.
  const pendingConfirmation = exchange?.status === 'PENDING' && exchange.settlementStatus === undefined
    && (exchange.resolution ?? exchange.status) === 'PENDING'
    && !exchange.legs?.some(leg => leg.resolution) ? confirmations.find(item =>
    item.quoteId === exchange.quoteId && item.userId === exchange.userId && (!item.batchId || item.batchId === exchange.batchId)) : undefined;
  const confirmation = selectedBatchId ? pendingConfirmation : savedQuote;
  const replay = useMutation({
    mutationFn: resumeExchangeConfirmation,
    networkMode: 'always',
    retry: false,
    /** Open the reported exchange and refresh the records that reflect its settlement. */
    onSuccess(outcome, original) {
      if (outcome.kind !== 'reported') return;
      const { batchId } = outcome.result;
      const quoteId = original.quoteId.toLowerCase();
      setSelectedReference(current => current === quoteId ? batchId : current);
      setReference(current => current.trim().toLowerCase() === quoteId ? batchId : current);
      void queryClient.invalidateQueries({ queryKey: ['operations-exchange-cases'] });
      void queryClient.invalidateQueries({ queryKey: ['operations-exchange-case'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-exchanges'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-exchange', batchId] });
    },
  });
  const replayWarning = confirmation?.quoteId === replay.variables?.quoteId && replay.data?.kind === 'uncertain'
    ? replay.data.message : null;

  /** Apply exact filters and refresh when the operator repeats the same search. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSelectedReference(null);
    const next = { userId: userId.trim() || undefined, status: status || undefined, page: 0, size: 20 };
    if (filters.userId === next.userId && filters.status === next.status && (filters.page ?? 0) === 0) {
      void list.refetch();
    } else {
      setFilters(next);
    }
  }

  /** Reload both views so a resolved exchange can leave the active review filter. */
  function refreshStatus() {
    void detail.refetch();
    void queryClient.invalidateQueries({ queryKey: ['admin-exchanges'] });
  }

  /** Open an exchange or saved quote, refreshing the outcome on a repeated lookup. */
  function findReference(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const requested = reference.trim().toLowerCase() || null;
    if (requested !== selectedReference) setSelectedReference(requested);
    else if (selectedBatchId) refreshStatus();
  }

  return <Stack spacing={2.5}>
    <Card variant="outlined" sx={{ p: 2.5 }}>
      <Typography variant="h6" component="h2">Find exchanges</Typography>
      <Box component="form" onSubmit={submit} sx={{ mt: 2 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5}>
          <TextField label="User ID" value={userId} onChange={event => setUserId(event.target.value)} size="small" fullWidth />
          <TextField select label="Current outcome" value={status} onChange={event => setStatus(event.target.value)} size="small" sx={{ minWidth: 220 }}>
            <MenuItem value="">All outcomes</MenuItem>
            {exchangeResolutions.map(value => <MenuItem key={value} value={value}>{readableCaseCode(value)}</MenuItem>)}
          </TextField>
          <Button type="submit" variant="contained">Search</Button>
        </Stack>
      </Box>
      <Box component="form" onSubmit={findReference} sx={{ mt: 1.5 }}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5}>
          <TextField label={unknownQuotes.length ? 'Exchange ID or saved quote ID' : 'Exchange ID'} value={reference}
            onChange={event => setReference(event.target.value)} size="small" fullWidth
            slotProps={{ htmlInput: { list: unknownQuotes.length ? 'saved-exchange-quotes' : undefined } }} />
          {unknownQuotes.length > 0 && <datalist id="saved-exchange-quotes">
            {unknownQuotes.map(item => <option key={item.quoteId} value={item.quoteId} />)}
          </datalist>}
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
          <TableContainer><Table aria-label="Exchange history results" sx={{ minWidth: 800 }}>
            <TableHead><TableRow>{['Exchange', 'User', 'Current outcome', 'Recorded execution', 'Created', 'Action'].map(label => <TableCell key={label} scope="col">{label}</TableCell>)}</TableRow></TableHead>
            <TableBody>{list.data.content.map(row => <TableRow key={row.batchId} selected={selectedBatchId === row.batchId}>
              <TableCell component="th" scope="row" sx={{ overflowWrap: 'anywhere' }}>{row.batchId}</TableCell>
              <TableCell sx={{ overflowWrap: 'anywhere' }}>{row.userId}</TableCell>
              <TableCell><CurrentOutcome exchange={row} compact /></TableCell>
              <TableCell>{readableCaseCode(row.status)}</TableCell>
              <TableCell>{caseDate(row.createdAt)}</TableCell>
              <TableCell><Button aria-label={`View exchange ${row.batchId}`} onClick={() => setSelectedReference(row.batchId)}>View</Button></TableCell>
            </TableRow>)}</TableBody>
          </Table></TableContainer>}
        <Stack direction="row" spacing={1.5} alignItems="center" sx={{ p: 2, flexWrap: 'wrap' }}>
          <Button disabled={list.data.page === 0 || list.isFetching} onClick={() => setFilters({ ...filters, page: list.data.page - 1 })}>Previous</Button>
          <Typography variant="body2">Page {list.data.page + 1} of {Math.max(list.data.totalPages, 1)} · {list.data.totalElements} exchanges</Typography>
          <Button disabled={list.data.page + 1 >= list.data.totalPages || list.isFetching} onClick={() => setFilters({ ...filters, page: list.data.page + 1 })}>Next</Button>
        </Stack>
      </>}
    </Card>

    {selectedReference && <Card component="section" aria-label="Exchange details" variant="outlined" sx={{ p: 2.5 }}>
      <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" flexWrap="wrap" sx={{ mb: 1.5 }}>
        <Typography variant="h6" component="h2">Exchange details</Typography>
        <Stack direction="row" gap={1} flexWrap="wrap">
          {selectedBatchId && <Button variant="outlined" disabled={detail.isFetching} onClick={refreshStatus}>Refresh status</Button>}
          {confirmation && <Button variant="outlined" disabled={replay.isPending || detail.isFetching}
            onClick={() => replay.mutate(confirmation)}>
            {selectedBatchId ? 'Resume settlement' : 'Retry confirmation'}
          </Button>}
        </Stack>
      </Stack>
      {!selectedBatchId && savedQuote && <Typography sx={{ overflowWrap: 'anywhere' }}>Quote {savedQuote.quoteId} · Outcome unknown</Typography>}
      {replayWarning && <Alert severity="warning" sx={{ mb: 1.5 }}>{replayWarning}</Alert>}
      {detail.isFetching && <LoadingStatus label="Loading exchange…" />}
      {detail.isError && <Alert severity="error" action={<Button color="inherit" onClick={refreshStatus}>Retry</Button>}>
        {detail.error instanceof Error ? detail.error.message : 'Unable to load the exchange.'}
      </Alert>}
      {detail.isSuccess && <HistoricalExchange exchange={detail.data} onOpenCase={onOpenCase} />}
    </Card>}
  </Stack>;
}

/** Keep the operational resolution visible and add target settlement only when it differs. */
function CurrentOutcome({ exchange, compact = false }: { exchange: AdminExchange; compact?: boolean }) {
  const { resolution, settlementStatus } = exchange;
  const outcome = readableCaseCode(resolution ?? settlementStatus ?? null);
  return <>
    {compact ? <Chip size="small" label={outcome} /> : <Typography>Current outcome · <strong>{outcome}</strong></Typography>}
    {settlementStatus && resolution && settlementStatus !== resolution &&
      <Typography variant={compact ? 'body2' : 'body1'}>Settlement · {readableCaseCode(settlementStatus)}</Typography>}
  </>;
}

/** Show settlement, recorded execution and audited leg decisions without treating skipped amounts as transfers. */
function HistoricalExchange({ exchange, onOpenCase }: { exchange: AdminExchange; onOpenCase: (matchId: string) => void }) {
  return <Stack spacing={1.3}>
    <Typography sx={{ overflowWrap: 'anywhere' }}>Exchange: {exchange.batchId}</Typography>
    <Typography sx={{ overflowWrap: 'anywhere' }}>User: {exchange.userId}</Typography>
    <CurrentOutcome exchange={exchange} />
    <Typography>Recorded execution · {readableCaseCode(exchange.status)}</Typography>
    {exchange.requestedSourceAmount != null && <Typography>
      Original request: {exchange.requestedSourceAmount} {exchange.sourceCurrency} · Quoted: {exchange.quotedSourceAmount} {exchange.sourceCurrency} · Unmatched: {exchange.unallocatedSourceAmount} {exchange.sourceCurrency}
    </Typography>}
    <Typography>
      Settlement target: {exchange.requestedAmount} {exchange.targetCurrency} · Settled: {exchange.allocatedAmount} {exchange.targetCurrency} · Remaining: {exchange.remainingAmount} {exchange.targetCurrency}
    </Typography>
    {exchange.legs?.map((leg, index) => <Box key={leg.matchId}>
      <Divider sx={{ mb: 1.5 }} />
      <Typography fontWeight={700}>Leg {index + 1} · {readableCaseCode(leg.resolution ?? leg.status)}</Typography>
      {leg.resolution && <Typography>Recorded execution · {readableCaseCode(leg.status)}</Typography>}
      {leg.beforeReconciliation && <Typography>Before verification · {readableCaseCode(leg.beforeReconciliation)}</Typography>}
      <Typography sx={{ overflowWrap: 'anywhere' }}>Match: {leg.matchId}</Typography>
      <Typography sx={{ overflowWrap: 'anywhere' }}>Offer: {leg.offerId}</Typography>
      {leg.status === 'SKIPPED'
        ? <Typography>No funds moved.</Typography>
        : <Typography>Send: {leg.counterAmount} {exchange.sourceCurrency} · Receive: {leg.matchedAmount} {exchange.targetCurrency} · Rate: {leg.rate}</Typography>}
      <Typography sx={{ overflowWrap: 'anywhere' }}>Transaction: {leg.transactionId ?? 'Unavailable'}</Typography>
      {(leg.resolution === 'RECOVERY_PENDING' || (!leg.resolution && (leg.status === 'REQUIRES_REVIEW' || leg.status === 'DISPATCH_PENDING'))) && <Button size="small"
        aria-label={'Open case for match ' + leg.matchId} onClick={() => onOpenCase(leg.matchId)}>
        Open case
      </Button>}
      {leg.transactionId && <ParticipantFees transactionId={leg.transactionId} />}
    </Box>)}
  </Stack>;
}
