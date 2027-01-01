import { type FormEvent, useState } from 'react';
import { Dialog, DialogActions, DialogContent, DialogTitle } from '@mui/material';
import { fullAmountLabel } from '../../../shared/fullAmount';
import { resolveRounding, roundingAction } from '../api/adminExchangesApi';
import { rehearsal } from '../api/exchangeRead';
import { useExchangePermission, useExchangeRead } from '../ExchangeAccess';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Alert, Box, Button, Card, Chip, Divider, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import CaseFields from './CaseFields';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import ParticipantFees from '../../fees/components/ParticipantFees';
import { exchangeResolutions, getAdminExchange, searchAdminExchanges, type AdminExchange, type ExchangeFilters } from '../api/adminExchangesApi';
import { resumeExchangeConfirmation, savedExchangeConfirmations } from '../api/exchangeConfirmations';
import { caseDate, readableCaseCode } from '../casePresentation';

/** Read batch history and legs. Only the standalone rehearsal may consult saved quote confirmations. */
export default function ExchangeHistoryView({ initialStatus, initialReference, isQuoteLink, onOpenCase }: {
  initialStatus: string; initialReference: string; isQuoteLink: boolean; onOpenCase: (matchId: string) => void;
}) {
  const queryClient = useQueryClient();
  const defaultStatus = exchangeResolutions.find(value => value === initialStatus) ?? '';
  const defaultReference = initialReference.trim().toLowerCase();
  const [userId, setUserId] = useState('');
  const [status, setStatus] = useState<string>(defaultStatus);
  const [reference, setReference] = useState(defaultReference);
  const [filters, setFilters] = useState<ExchangeFilters>({ page: 0, size: 20, status: defaultStatus || undefined });
  const [selectedReference, setSelectedReference] = useState<string | null>(defaultReference || null);
  const confirmations = rehearsal ? savedExchangeConfirmations() : [];
  const savedQuote = confirmations.find(item => item.quoteId.toLowerCase() === selectedReference);
  const unknownQuotes = confirmations.filter(item => !item.batchId);
  const selectingQuote = savedQuote || (isQuoteLink && selectedReference === defaultReference);
  const selectedBatchId = selectingQuote ? savedQuote?.batchId?.toLowerCase() ?? null : selectedReference;
  const list = useExchangeRead('batches', ['admin-exchanges', filters], signal => searchAdminExchanges(filters, signal));
  const detail = useExchangeRead('batches', ['admin-exchange', selectedBatchId],
    signal => getAdminExchange(selectedBatchId!, signal), !!selectedBatchId);
  const exchange = detail.isSuccess ? detail.data : undefined;
  // A rejected leg can report a returned hold while later offers can still proceed.
  // Only the operational resolution and the closed-queue marker restrict an otherwise processing replay.
  const pendingConfirmation = exchange?.status === 'PENDING' && exchange.settlementStatus === undefined
    && (exchange.currentOutcome === undefined || exchange.currentOutcome === 'PROCESSING')
    && (exchange.resolution ?? exchange.status) === 'PENDING'
    && !exchange.legs?.some(leg => leg.resolution) ? confirmations.find(item =>
    item.quoteId === exchange.quoteId && item.userId === exchange.userId && (!item.batchId || item.batchId === exchange.batchId)) : undefined;
  const confirmation = selectedBatchId ? pendingConfirmation : savedQuote;
  const replay = useMutation({
    mutationFn: rehearsal ? resumeExchangeConfirmation : undefined,
    networkMode: 'always',
    retry: false,
    /** Retire only the expired selection, or open the reported batch and refresh settlement views. */
    onSuccess(outcome, original) {
      const quoteId = original.quoteId.toLowerCase();
      if (outcome.kind === 'rejected') {
        setSelectedReference(current => current === quoteId ? null : current);
        setReference(current => current.trim().toLowerCase() === quoteId ? '' : current);
        return;
      }
      if (outcome.kind !== 'reported') return;
      const { batchId } = outcome.result;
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
          <TextField select label="Operational outcome" value={status} onChange={event => setStatus(event.target.value)} size="small" sx={{ minWidth: 220 }}>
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

    {replay.data?.kind === 'rejected' && <Alert severity="warning" onClose={() => replay.reset()}>
      {replay.data.message}
    </Alert>}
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
            <TableHead><TableRow>{['Exchange', 'User', 'Current outcome', 'Gross settlement', 'Recorded execution', 'Created', 'Action'].map(label => <TableCell key={label} scope="col">{label}</TableCell>)}</TableRow></TableHead>
            <TableBody>{list.data.content.map(row => <TableRow key={row.batchId} selected={selectedBatchId === row.batchId}>
              <TableCell component="th" scope="row" sx={{ minWidth: 150, overflowWrap: 'anywhere' }}>{row.batchId}</TableCell>
              <TableCell sx={{ minWidth: 150, overflowWrap: 'anywhere' }}>{row.userId}</TableCell>
              <TableCell><CurrentOutcome exchange={row} compact /></TableCell>
              <TableCell sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                {row.amounts && <Typography variant="body2">{row.amounts.settledSourceAmount} {row.sourceCurrency} →</Typography>}
                {row.amounts?.settledTargetAmount ?? row.allocatedAmount} {row.targetCurrency}
              </TableCell>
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
          {rehearsal && confirmation && <Button variant="outlined" disabled={replay.isPending || detail.isFetching}
            onClick={() => replay.mutate(selectedBatchId ? { ...confirmation, batchId: selectedBatchId } : confirmation)}>
            {selectedBatchId ? 'Resume settlement' : 'Retry confirmation'}
          </Button>}
        </Stack>
      </Stack>
      {!selectedBatchId && savedQuote && <Typography sx={{ overflowWrap: 'anywhere' }}>Quote {savedQuote.quoteId} · Outcome unknown</Typography>}
      {!selectedBatchId && !savedQuote && <Alert severity="info">No saved confirmation for this quote in this browser.</Alert>}
      {replayWarning && <Alert severity="warning" sx={{ mb: 1.5 }}>{replayWarning}</Alert>}
      {detail.isFetching && <LoadingStatus label="Loading exchange…" />}
      {detail.isError && <Alert severity="error" action={<Button color="inherit" onClick={refreshStatus}>Retry</Button>}>
        {detail.error instanceof Error ? detail.error.message : 'Unable to load the exchange.'}
      </Alert>}
      {detail.isSuccess && <HistoricalExchange exchange={detail.data} onOpenCase={onOpenCase} />}
      {rehearsal && fullAmountLabel && detail.isSuccess && <RoundingControl key={detail.data.batchId} exchange={detail.data} fetching={detail.isFetching} />}
    </Card>}
  </Stack>;
}

/** Reconcile an unresolved charge or release a waived hold. Refresh history and revenue after any outcome. */
function RoundingControl({ exchange, fetching }: { exchange: AdminExchange; fetching: boolean }) {
  const client = useQueryClient();
  const [prompt, setPrompt] = useState<AdminExchange | null>(null);
  const { batchId, quotedTerms, sourceCurrency } = exchange;
  const action = roundingAction(exchange);
  const reconciling = exchange.payment?.holdStatus === 'RECONCILING';
  const label = action === 'COLLECT' ? 'Reconcile rounding charge'
    : (reconciling ? 'Resume rounding release' : 'Release rounding hold');
  const command = useMutation({
    networkMode: 'always', retry: false,
    mutationFn: (intent: 'COLLECT' | 'RELEASE') => resolveRounding(batchId, intent),
    /** Refresh after a lost reply as well as a verified response. */
    onSettled: () => Promise.all([
      client.invalidateQueries({ queryKey: ['admin-exchange', batchId] }),
      client.invalidateQueries({ queryKey: ['admin-exchanges'] }),
      client.invalidateQueries({ queryKey: ['wallet-revenue'] }),
    ]),
  });
  const busy = fetching || command.isPending;
  return <Stack spacing={1} mt={1}>
    {command.isError && <Alert severity="warning">{command.error.message}</Alert>}
    {command.data && <Alert severity={command.data.pending ? 'warning' : 'info'}>
      {command.data.pending ? 'Rounding is pending. Review the refreshed hold before retrying.' : 'Review the refreshed rounding decision.'}
      {' '}Reference {command.data.reference}
    </Alert>}
    {action && quotedTerms && <>
      {action === 'COLLECT' && <Alert severity="warning">
        Automatic collection is unconfirmed. Refresh the status before reconciling.
      </Alert>}
      <Button sx={{ alignSelf: 'start' }} variant="outlined" onClick={() => setPrompt(exchange)} disabled={busy}>{label}</Button>
      <Dialog open={prompt === exchange} onClose={() => setPrompt(null)} aria-labelledby="rounding-confirm">
        <DialogTitle id="rounding-confirm">{label}?</DialogTitle>
        <DialogContent>
          <Typography sx={{ overflowWrap: 'anywhere' }}>Exchange {batchId}</Typography>
          {action === 'COLLECT' && <Typography>Matching checks Wallet for the original charge. If it already posted, Matching records the receipt.</Typography>}
          {action === 'RELEASE' && reconciling && <Typography>Matching will verify the original request with Wallet before completing it.</Typography>}
          <Typography>{action === 'COLLECT' ? 'If still eligible and unpaid, collect the held amount' : 'Return the hold to the customer’s available balance'}
            {' '}· {quotedTerms.proposedCharge} {sourceCurrency}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPrompt(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy} onClick={() => { setPrompt(null); command.mutate(action); }}>Confirm</Button>
        </DialogActions>
      </Dialog>
    </>}
  </Stack>;
}

/** Show target coverage, original request coverage and any separate recovery. Older servers only report resolution. */
function CurrentOutcome({ exchange, compact = false }: { exchange: AdminExchange; compact?: boolean }) {
  const { resolution, settlementStatus, currentOutcome, requestCoverage } = exchange;
  if (currentOutcome) {
    const outcome = readableCaseCode(currentOutcome);
    const label = requestCoverage ? `Target · ${outcome}` : outcome;
    const secondary = compact ? 'body2' : 'body1';
    return <>
      {compact ? <Chip size="small" label={label} /> : <Typography fontWeight={700}>{label}</Typography>}
      {requestCoverage && exchange.quoteId &&
        <Typography variant={secondary}>Original request · {readableCaseCode(requestCoverage)}</Typography>}
      {resolution && resolution !== currentOutcome && resolution !== requestCoverage && resolution !== 'PENDING' &&
        <Typography variant={secondary}>Operations · {readableCaseCode(resolution)}</Typography>}
    </>;
  }
  const outcome = readableCaseCode(resolution ?? settlementStatus ?? null);
  return <>
    {compact ? <Chip size="small" label={outcome} /> : <Typography>Current outcome · <strong>{outcome}</strong></Typography>}
    {settlementStatus && resolution && settlementStatus !== resolution &&
      <Typography variant={compact ? 'body2' : 'body1'}>Settlement · {readableCaseCode(settlementStatus)}</Typography>}
  </>;
}

/** Keep the original quote, actual trade principal, custody and posted charge separate through refunds. */
function HistoryAmounts({ exchange }: { exchange: AdminExchange }) {
  const { amounts, sourceCurrency, targetCurrency, quotedTerms, payment } = exchange;
  if (!amounts) return <>
    {exchange.requestedSourceAmount != null && <Typography>
      Original request: {exchange.requestedSourceAmount} {exchange.sourceCurrency} · Quoted: {exchange.quotedSourceAmount} {exchange.sourceCurrency} · Unmatched: {exchange.unallocatedSourceAmount} {exchange.sourceCurrency}
    </Typography>}
    <Typography>
      Settlement target: {exchange.requestedAmount} {exchange.targetCurrency} · Settled: {exchange.allocatedAmount} {exchange.targetCurrency} · Remaining: {exchange.remainingAmount} {exchange.targetCurrency}
    </Typography>
  </>;

  const fields: [string, string][] = [];
  if (quotedTerms && payment) {
    fields.push(
      ['Requested budget', `${amounts.requestedSourceAmount} ${sourceCurrency}`],
      ['Quoted principal', `${quotedTerms.principal} ${sourceCurrency}`],
      ['Proposed rounding charge', `${quotedTerms.proposedCharge} ${sourceCurrency}`],
      ['Quoted total debit', `${quotedTerms.totalDebit} ${sourceCurrency}`],
      ['Remaining budget at quote', `${quotedTerms.unspentSourceAmount} ${sourceCurrency}`],
      ['Quoted net receipt', `${quotedTerms.netReceipt} ${targetCurrency}`],
      ['Principal exchanged', `${amounts.settledSourceAmount} ${sourceCurrency}`],
      ['Gross receipt on settled trades', `${amounts.settledTargetAmount} ${targetCurrency}`],
      ['Rounding decision', payment.status === 'WAIVED' ? 'Permanently waived' : readableCaseCode(payment.status)],
      ['Rounding hold', payment.holdStatus ? readableCaseCode(payment.holdStatus) : 'Not recorded'],
      ['Confirmed collection', `${payment.collectedAmount} ${sourceCurrency}`],
      ['Confirmed rounding refund', `${payment.refundedAmount} ${sourceCurrency}`],
    );
    if (payment.status === 'WAIVED') fields.push(['Waived amount', `${payment.waivedAmount} ${sourceCurrency}`]);
    if (payment.status === 'NO_CHARGE') fields.push(['Reason', readableCaseCode(quotedTerms.reason)]);
  } else if (exchange.quoteId) {
    fields.push(
      ['Original request', `${amounts.requestedSourceAmount} ${sourceCurrency}`],
      ['Quoted exchange', `${amounts.quotedSourceAmount} ${sourceCurrency} → ${amounts.quotedTargetAmount} ${targetCurrency}`],
      ['Outside the quote', `${amounts.unquotedSourceAmount} ${sourceCurrency}`],
      ['Quoted but unsettled', `${amounts.unsettledSourceAmount} ${sourceCurrency}`],
      ['Total unfulfilled', `${amounts.unfulfilledSourceAmount} ${sourceCurrency}`],
    );
  } else {
    fields.push(['Requested target', `${amounts.requestedTargetAmount} ${targetCurrency}`]);
  }
  fields.push(['Target outstanding', `${amounts.remainingTargetAmount} ${targetCurrency}`]);
  if (!payment) fields.push(['Gross settled', `${amounts.settledSourceAmount} ${sourceCurrency} → ${amounts.settledTargetAmount} ${targetCurrency}`]);
  return <Box>
    <Typography variant="subtitle1" component="h3" fontWeight={700}>Exchange amounts</Typography>
    {exchange.requestCoverage == null &&
      <Typography color="text.secondary" variant="body2">Amounts are provisional while this exchange is open.</Typography>}
    <CaseFields fields={fields} />
    <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
      {payment ? 'Only confirmed collection counts toward revenue. A waiver can still have a hold awaiting release.'
        : 'Settlement amounts exclude fees. Each offer shows any confirmed return separately.'}
    </Typography>
  </Box>;
}

/** Show settlement, recorded execution and audited leg decisions without treating skipped amounts as transfers. */
function HistoricalExchange({ exchange, onOpenCase }: { exchange: AdminExchange; onOpenCase: (matchId: string) => void }) {
  const showFees = useExchangePermission('fees');
  const canReview = useExchangePermission('cases');
  return <Stack spacing={1.3}>
    <Typography sx={{ overflowWrap: 'anywhere' }}>Exchange: {exchange.batchId}</Typography>
    <Typography sx={{ overflowWrap: 'anywhere' }}>User: {exchange.userId}</Typography>
    <CurrentOutcome exchange={exchange} />
    <Typography>Recorded execution · {readableCaseCode(exchange.status)}</Typography>
    <HistoryAmounts exchange={exchange} />
    {exchange.legs?.map((leg, index) => {
      const recovery = leg.recoveryOutcome ?? leg.resolution;
      return <Box key={leg.matchId}>
        <Divider sx={{ mb: 1.5 }} />
        <Typography fontWeight={700}>Leg {index + 1} · {readableCaseCode(recovery ?? leg.status)}</Typography>
        {recovery && <Typography>Recorded execution · {readableCaseCode(leg.status)}</Typography>}
        {leg.beforeReconciliation && <Typography>Before verification · {readableCaseCode(leg.beforeReconciliation)}</Typography>}
        <Typography sx={{ overflowWrap: 'anywhere' }}>Match: {leg.matchId}</Typography>
        <Typography sx={{ overflowWrap: 'anywhere' }}>Offer: {leg.offerId}</Typography>
        {leg.status === 'SKIPPED' ? <Typography>No funds moved.</Typography>
          : recovery === 'FUNDS_RETURNED' ? <Typography>Returned to available balance · {leg.counterAmount} {exchange.sourceCurrency}</Typography>
          : <Typography>{leg.status === 'SETTLED' ? 'Gross settled' : 'Planned exchange'} · {leg.counterAmount} {exchange.sourceCurrency} → {leg.matchedAmount} {exchange.targetCurrency} · Rate: {leg.rate}</Typography>}
        <Typography sx={{ overflowWrap: 'anywhere' }}>Transaction: {leg.transactionId ?? 'Unavailable'}</Typography>
        {canReview && (recovery === 'RECOVERY_PENDING' || (!recovery && (leg.status === 'REQUIRES_REVIEW' || leg.status === 'DISPATCH_PENDING'))) && <Button size="small"
          aria-label={'Open case for match ' + leg.matchId} onClick={() => onOpenCase(leg.matchId)}>
          Open case
        </Button>}
        {showFees && leg.transactionId && <ParticipantFees transactionId={leg.transactionId} />}
      </Box>;
    })}
  </Stack>;
}
