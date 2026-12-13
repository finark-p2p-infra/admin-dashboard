import { type FormEvent, useRef, useState } from 'react';
import { Alert, Box, Button, Card, Chip, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { isOperationsCaseId, OperationsCaseError, searchOperationsExchangeCases, type OperationsExchangeCaseFilters, type OperationsExchangeCaseSummary } from '../api/operationsCasesApi';
import { caseAge, caseDate, evidenceLabel, readableCaseCode, recoveryLabel } from '../casePresentation';
import OperationsCaseDetail from './OperationsCaseDetail';

const pageSize = 20;

/** Search unresolved Matching cases, trace failed reads and open any case by its original match ID. */
export default function OperationsCaseQueue() {
  const [params, setParams] = useSearchParams();
  const offerId = params.get('offerId') ?? undefined;
  const invalidOffer = offerId !== undefined && !isOperationsCaseId(offerId);
  const requestedMatch = params.get('matchId') ?? '';
  const selected = isOperationsCaseId(requestedMatch) ? requestedMatch.toLowerCase() : null;
  const queueHeading = useRef<HTMLHeadingElement>(null);
  const [batchId, setBatchId] = useState('');
  const [transactionId, setTransactionId] = useState('');
  const [invalid, setInvalid] = useState({ batch: false, transaction: false });
  const [filters, setFilters] = useState<OperationsExchangeCaseFilters>({ page: 0, size: pageSize });
  const query = useQuery({
    queryKey: ['operations-exchange-cases', { ...filters, offerId }],
    queryFn: ({ signal }) => searchOperationsExchangeCases({ ...filters, offerId }, signal),
    enabled: !invalidOffer,
    retry: false,
  });

  /** A manual lookup can target any offer. Keep the filter only when opening a scoped queue row. */
  function leaveOfferScope(matchId?: string) {
    const next = new URLSearchParams(params);
    next.delete('offerId');
    if (matchId) next.set('matchId', matchId);
    else next.delete('matchId');
    setParams(next);
  }

  /** Keep the original match ID shareable independently of the current result page. */
  function openCase(matchId: string | null) {
    if (matchId === requestedMatch || (matchId === null && !requestedMatch)) return;
    const next = new URLSearchParams(params);
    if (matchId) next.set('matchId', matchId);
    else next.delete('matchId');
    setParams(next);
  }

  /** Validate exact identifiers and page from the beginning of the filtered queue. */
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (invalidOffer) return;
    const batch = batchId.trim().toLowerCase();
    const transaction = transactionId.trim().toLowerCase();
    const mistakes = { batch: Boolean(batch) && !isOperationsCaseId(batch), transaction: Boolean(transaction) && !isOperationsCaseId(transaction) };
    setInvalid(mistakes);
    if (mistakes.batch || mistakes.transaction) return;

    const next = { batchId: batch || undefined, transactionId: transaction || undefined, page: 0, size: pageSize };
    openCase(null);
    if (filters.batchId === next.batchId && filters.transactionId === next.transactionId && filters.page === 0) {
      void query.refetch();
    } else {
      setFilters(next);
    }
  }

  /** Page only through the existing filtered queue and clear its previous selection. */
  function changePage(page: number) {
    queueHeading.current?.focus();
    openCase(null);
    setFilters(current => ({ ...current, page }));
  }

  /** Return keyboard focus to the queue when the operator closes the case detail. */
  function closeCase() {
    openCase(null);
    queueHeading.current?.focus();
  }

  return <Stack spacing={2.5}>
    <Card variant="outlined" sx={{ p: 2.5 }}>
      <Typography component="h2" variant="h6" sx={{ mb: 1.5 }}>Find cases</Typography>
      {offerId !== undefined && <Alert severity={invalidOffer ? 'warning' : 'info'} sx={{ mb: 2, overflowWrap: 'anywhere' }}
        action={<Button size="small" onClick={() => leaveOfferScope()}>Clear offer</Button>}>
        {invalidOffer ? 'Invalid offer ID. Clear this filter to browse cases.' : `Unresolved cases for offer ${offerId}`}
      </Alert>}
      <Box component="form" aria-label="Filter unresolved cases" onSubmit={search}>
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'flex-start' }}>
          <TextField label="Batch ID" value={batchId} size="small" fullWidth error={invalid.batch}
            helperText={invalid.batch ? 'Enter a valid batch ID.' : undefined}
            onChange={event => { setBatchId(event.target.value); setInvalid(current => ({ ...current, batch: false })); }} />
          <TextField label="Transaction ID" value={transactionId} size="small" fullWidth error={invalid.transaction}
            helperText={invalid.transaction ? 'Enter a valid transaction ID.' : undefined}
            onChange={event => { setTransactionId(event.target.value); setInvalid(current => ({ ...current, transaction: false })); }} />
          <Button type="submit" variant="contained" disabled={invalidOffer} sx={{ minHeight: 40, flexShrink: 0 }}>Search</Button>
        </Stack>
      </Box>
      <MatchLookup key={requestedMatch} initialValue={requestedMatch} onOpen={leaveOfferScope} />
    </Card>

    <Box sx={{
      display: 'grid',
      gridTemplateColumns: selected ? { xs: 'minmax(0, 1fr)', xl: 'minmax(0, 1.5fr) minmax(0, 1fr)' } : 'minmax(0, 1fr)',
      alignItems: 'start',
      gap: 2.5,
    }}>
      <Card component="section" aria-labelledby="operations-case-queue-heading" aria-busy={query.isFetching} variant="outlined" sx={{ minWidth: 0 }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ p: 2.5 }}>
          <Typography id="operations-case-queue-heading" ref={queueHeading} tabIndex={-1} component="h2" variant="h6">Case queue</Typography>
          <Button size="small" variant="outlined" disabled={invalidOffer || query.isFetching} onClick={() => void query.refetch()}>Refresh queue</Button>
        </Stack>
        {query.isFetching && <Box sx={{ px: 2.5, pb: 2 }}><LoadingStatus label="Loading exchange cases…" /></Box>}
        {query.isError && <Alert severity="error" sx={{ mx: 2.5, mb: 2 }}
          action={<Button color="inherit" onClick={() => void query.refetch()}>Retry</Button>}>
          {query.error instanceof OperationsCaseError ? query.error.message : 'Unable to load exchange cases.'}
          {query.error instanceof OperationsCaseError && <Typography variant="caption" display="block" sx={{ overflowWrap: 'anywhere' }}>
            Reference {query.error.correlationId}
          </Typography>}
        </Alert>}
        {query.isSuccess && <>
          {query.data.items.length === 0
            ? <Typography color="text.secondary" sx={{ px: 2.5, pb: 2 }}>No unresolved cases match this search.</Typography>
            : <TableContainer><Table size="small" aria-label="Unresolved exchange cases" sx={{ minWidth: 640 }}>
              <TableHead><TableRow>
                {['Match', 'Case status', 'Principal', 'Last recorded evidence', 'Opened'].map(label => <TableCell key={label} scope="col">{label}</TableCell>)}
              </TableRow></TableHead>
              <TableBody>{query.data.items.map(item => <CaseQueueRow key={item.matchId} item={item}
                selected={selected === item.matchId.toLowerCase()} onOpen={openCase} />)}</TableBody>
            </Table></TableContainer>}
          {(query.data.page > 0 || query.data.hasNext) && <Stack direction="row" alignItems="center" spacing={1.5} sx={{ p: 1.8 }}>
            <Button disabled={query.data.page === 0 || query.isFetching} onClick={() => changePage(query.data.page - 1)}>Previous</Button>
            <Typography variant="body2" aria-live="polite">Page {query.data.page + 1}</Typography>
            <Button disabled={!query.data.hasNext || query.isFetching} onClick={() => changePage(query.data.page + 1)}>Next</Button>
          </Stack>}
        </>}
      </Card>
      {selected && <OperationsCaseDetail key={selected} matchId={selected} onClose={closeCase} />}
    </Box>
  </Stack>;
}

/** Open a known match directly, including cases outside the unresolved queue. */
function MatchLookup({ initialValue, onOpen }: { initialValue: string; onOpen: (id: string) => void }) {
  const [value, setValue] = useState(initialValue);
  const [invalid, setInvalid] = useState(Boolean(initialValue) && !isOperationsCaseId(initialValue));

  /** Match the API's exact lookup shape before changing the selected case. */
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const matchId = value.trim().toLowerCase();
    if (!isOperationsCaseId(matchId)) {
      setInvalid(true);
      return;
    }
    onOpen(matchId);
  }

  return <Box component="form" aria-label="Open a case by match ID" onSubmit={submit} sx={{ mt: 1.5 }}>
    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'flex-start' }}>
      <TextField label="Match ID" value={value} size="small" fullWidth error={invalid}
        helperText={invalid ? 'Enter a valid match ID.' : undefined}
        onChange={event => { setValue(event.target.value); setInvalid(false); }} />
      <Button type="submit" variant="outlined" disabled={!value.trim()} sx={{ minHeight: 40, flexShrink: 0 }}>Open case</Button>
    </Stack>
  </Box>;
}

/** Display Matching's persisted case summary and historical evidence in separate columns. */
function CaseQueueRow({ item, selected, onOpen }: { item: OperationsExchangeCaseSummary; selected: boolean; onOpen: (id: string) => void }) {
  const observed = item.lastRecordedEvidence;
  return <TableRow selected={selected}>
    <TableCell component="th" scope="row" sx={{ minWidth: 155 }}>
      <Button size="small" onClick={() => onOpen(item.matchId.toLowerCase())} aria-label={'View case ' + item.matchId}
        aria-current={selected ? true : undefined} sx={{ px: 0.4 }}>View case</Button>
      <Typography variant="caption" component="div" sx={{ overflowWrap: 'anywhere' }}>{item.matchId}</Typography>
    </TableCell>
    <TableCell>
      <Stack spacing={0.5} alignItems="flex-start">
        <Chip size="small" label={readableCaseCode(item.matchingStatus)} variant="outlined" />
        <Typography variant="caption" color="text.secondary">{item.path === 'QUOTED' ? 'Quoted exchange' : 'Manual batch'}</Typography>
        {item.recoveryStatus && <Typography variant="caption">{recoveryLabel(item.recoveryStatus)}</Typography>}
      </Stack>
    </TableCell>
    <TableCell>
      <Typography variant="body2" sx={{ whiteSpace: 'nowrap' }}>{item.sourceAmount} {item.sourceCurrency}</Typography>
      <Typography variant="body2" sx={{ whiteSpace: 'nowrap' }}>{item.targetAmount} {item.targetCurrency}</Typography>
    </TableCell>
    <TableCell>{observed ? <>
      <Typography variant="body2">{evidenceLabel(observed.outcome)}</Typography>
      <Typography variant="caption" color="text.secondary" component="time" dateTime={observed.recordedAt}>{caseDate(observed.recordedAt)}</Typography>
    </> : <Typography variant="body2" color="text.secondary">Unavailable</Typography>}</TableCell>
    <TableCell>
      <Typography variant="body2" component="time" dateTime={item.openedAt} display="block">{caseDate(item.openedAt)}</Typography>
      <Typography variant="caption" color="text.secondary">{caseAge(item.ageSeconds)}</Typography>
    </TableCell>
  </TableRow>;
}
