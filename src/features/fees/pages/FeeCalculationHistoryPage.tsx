import { useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import {
  Alert, Box, Button, Card, Chip, FormControl, InputLabel, MenuItem, Select, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { FeeApiError, historyReferences, listFeeCalculations, validHistoryReference } from '../api/feesApi';

const defaultType = 'TRANSACTION_PARTICIPANT';

interface HistoryProps {
  permissions: readonly string[];
  recheck: () => void;
}

/** Search saved Fee snapshots for the verified session. Retire results when its grant or selector changes. */
export default function FeeCalculationHistoryPage({ permissions, recheck }: HistoryProps) {
  const [params, setParams] = useSearchParams();
  const initialReference = params.get('referenceId') || '';
  const [referenceType, setReferenceType] = useState(defaultType);
  const [referenceId, setReferenceId] = useState(initialReference);
  const [error, setError] = useState('');
  const [denial, setDenial] = useState('');
  const [submitted, setSubmitted] = useState(() => validHistoryReference(initialReference)
    ? { id: initialReference, type: defaultType, key: crypto.randomUUID() } : null);
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState('');

  // Consume a permitted legacy deep link only once. A later session must not repeat its search.
  useEffect(() => {
    if (params.has('referenceId')) setParams({}, { replace: true });
  }, [params, setParams]);

  const result = useQuery({
    // Keep search selectors out of query diagnostics. Each submission owns its own result.
    queryKey: ['fee-calculations', submitted?.key, page],
    queryFn: ({ signal }) => listFeeCalculations(submitted!.id, submitted!.type, page, permissions, signal),
    enabled: Boolean(submitted), retry: false, gcTime: 0, networkMode: 'always',
    refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const failure = result.error instanceof FeeApiError ? result.error : null;
  useEffect(() => {
    if (failure?.status !== 401 && failure?.status !== 403) return;
    setSubmitted(null);
    setReferenceId('');
    setReferenceType(defaultType);
    setSelectedId('');
    setDenial(failure.guidance);
    recheck();
  }, [failure, recheck]);

  const records = result.data?.content ?? [];
  const selected = records.find((record) => record.feeCalculationId === selectedId) ?? records[0];

  /** Validate the reference before loading the first page of matching history. */
  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = referenceId.trim();
    setDenial('');
    if (!validHistoryReference(id)) {
      setError('Enter a valid reference ID in UUID format.');
      setSubmitted(null);
      return;
    }
    setError('');
    setPage(0);
    setSelectedId('');
    setSubmitted({ id, type: referenceType, key: crypto.randomUUID() });
  }

  return <Box>
    <Typography variant="h4" component="h1" sx={{ mb: 0.75 }}>Fee calculation history</Typography>
    <Typography color="text.secondary" sx={{ mb: 2.5 }}>Look up exchange, deposit, transfer and withdrawal calculations.</Typography>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) 316px' }, gap: 2.5, alignItems: 'start' }}>
      <Stack spacing={2.5} sx={{ minWidth: 0 }}>
        <Card variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
          <Typography component="h2" variant="h6" sx={{ mb: 0.5 }}>Find calculations</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Search by reference type and ID. Exchange participant fees use the transaction ID.</Typography>
          <Box component="form" onSubmit={handleSearch} autoComplete="off" sx={{ containerType: 'inline-size' }}>
            <Box sx={{ display: 'grid', gap: 1.5, alignItems: 'start', gridTemplateColumns: 'minmax(0, 1fr)',
              '@container (min-width: 746px)': { gridTemplateColumns: '248px minmax(0, 1fr) 170px' } }}>
              <FormControl size="small">
                <InputLabel id="fee-history-reference-type">Reference type</InputLabel>
                <Select labelId="fee-history-reference-type" value={referenceType} label="Reference type"
                  onChange={(event) => { setReferenceType(event.target.value); setDenial(''); setSubmitted(null); setSelectedId(''); }}>
                  {Object.entries(historyReferences).map(([value, label]) => <MenuItem key={value} value={value}>{label}</MenuItem>)}
                </Select>
              </FormControl>
              <TextField label="Reference ID" size="small" fullWidth required
                sx={{ '& input': { fontFamily: 'monospace', fontSize: 12.5, height: 23 } }} value={referenceId} error={Boolean(error)} helperText={error || 'Enter a UUID.'}
                onChange={(event) => { setReferenceId(event.target.value); setDenial(''); setError(''); setSubmitted(null); setSelectedId(''); }} />
              <Button type="submit" variant="contained" startIcon={<SearchRoundedIcon />} sx={{ minHeight: 40 }}>Find calculations</Button>
            </Box>
          </Box>
        </Card>

        <Card variant="outlined" sx={{ minWidth: 0 }}>
          <Box sx={{ p: { xs: 2, md: 2.5 } }}>
            <Typography component="h2" variant="h6">Search results</Typography>
            {denial && <Alert severity="warning" sx={{ mt: 1 }}>{denial}</Alert>}
            {!submitted && !denial && <Typography variant="body2" color="text.secondary">Enter a reference to find calculations.</Typography>}
            {submitted && result.isFetching && <LoadingStatus label="Loading calculations…" />}
            {submitted && result.isError && !result.isFetching && <Alert severity="error" sx={{ mt: 1 }}>
              {failure?.guidance ?? 'Fee history is temporarily unavailable.'}
              {![400, 401, 403].includes(failure?.status ?? 0) &&
                <Button size="small" onClick={() => void result.refetch()}>Retry</Button>}
            </Alert>}
            {submitted && result.isSuccess && !result.isFetching && <Typography variant="body2" color="text.secondary">
              {result.data.totalElements} calculation{result.data.totalElements === 1 ? '' : 's'} found.
            </Typography>}
          </Box>
          {submitted && result.isSuccess && !result.isFetching && (records.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ px: 2.5, pb: 2.5 }}>No calculations found for this reference.</Typography>
          ) : <>
            <TableContainer tabIndex={0} role="region" aria-label="Fee results"><Table aria-label="Fee calculations"
              sx={{ minWidth: 760, '& .MuiTableCell-root': { px: 1.25 } }}>
              <TableHead><TableRow><TableCell>Calculated at</TableCell><TableCell>Participant</TableCell><TableCell>Fee type</TableCell><TableCell>Gross amount</TableCell><TableCell>Fee</TableCell><TableCell>Status</TableCell><TableCell>Version</TableCell><TableCell align="right">Action</TableCell></TableRow></TableHead>
              <TableBody>{records.map((record) => <TableRow key={record.feeCalculationId} selected={record.feeCalculationId === selected?.feeCalculationId}>
                <TableCell>{new Date(record.calculatedAt).toLocaleString()}</TableCell>
                <TableCell>{record.participantRole || 'Not recorded'}</TableCell><TableCell>{record.feeType}</TableCell>
                <TableCell>{record.grossAmount}</TableCell><TableCell>{record.feeAmount} {record.feeCurrency ?? '· Currency not recorded'}</TableCell>
                <TableCell><Chip size="small" label={record.status} variant="outlined" /></TableCell>
                <TableCell>{record.feeConfigVersion ?? 'Not recorded'}</TableCell><TableCell align="right"><Button size="small" onClick={() => setSelectedId(record.feeCalculationId)} aria-label={`View ${record.participantRole ?? record.referenceType} calculation`}>View</Button></TableCell>
              </TableRow>)}</TableBody>
            </Table></TableContainer>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ p: 2 }}>
              <Button disabled={page === 0} onClick={() => { setPage((current) => current - 1); setSelectedId(''); }}>Previous</Button>
              <Typography variant="body2">Page {result.data.number + 1} of {Math.max(1, result.data.totalPages)}</Typography>
              <Button disabled={page + 1 >= result.data.totalPages} onClick={() => { setPage((current) => current + 1); setSelectedId(''); }}>Next</Button>
            </Stack>
          </>)}
        </Card>
      </Stack>

      <Card variant="outlined" component="aside" sx={{ p: { xs: 2, md: 2.5 } }} aria-label="Calculation details">
        <Typography component="h2" variant="h6" sx={{ mb: 1 }}>Calculation details</Typography>
        {submitted && result.isSuccess && !result.isFetching && selected ? <Stack spacing={1.5}>
          <Chip label={selected.status} size="small" variant="outlined" sx={{ alignSelf: 'flex-start' }} />
          {[
            ['Calculation ID', selected.feeCalculationId], ['Reference ID', selected.referenceId], ['Reference type', selected.referenceType],
            ['Participant role', selected.participantRole ?? 'Not recorded'], ['Payer user ID', selected.payerUserId ?? 'Not recorded'],
            ['Fee', `${selected.feeAmount} ${selected.feeCurrency ?? '· Currency not recorded'}`], ['Net amount', selected.netAmount],
            ['Total debit amount', selected.totalDebitAmount ?? 'Not recorded'], ['Configuration ID', selected.feeConfigId ?? 'Not recorded'],
            ['Configuration version', selected.feeConfigVersion ?? 'Not recorded'],
          ].map(([label, value]) => <Box key={label}><Typography variant="caption" color="text.secondary">{label}</Typography>
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{value}</Typography></Box>)}
        </Stack> : <Typography variant="body2" color="text.secondary">Select a calculation to see its details.</Typography>}
      </Card>
    </Box>
  </Box>;
}
