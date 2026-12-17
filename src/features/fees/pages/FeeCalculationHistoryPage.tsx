import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import {
  Alert, Box, Button, Card, Chip, FormControl, InputLabel, MenuItem, Select, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { listFeeCalculations } from '../api/feesApi';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const referenceTypes = [
  { value: 'TRANSACTION_PARTICIPANT', label: 'Exchange participant fees' },
  { value: 'TRANSACTION_SETTLEMENT', label: 'Legacy exchange settlement' },
  { value: 'TRANSFER', label: 'Transfer' },
  { value: 'DEPOSIT', label: 'Deposit' },
  { value: 'WITHDRAWAL', label: 'Withdrawal' },
];

/** Search recorded fee snapshots by their exact reference and show their participant when available. */
export default function FeeCalculationHistoryPage() {
  const [params] = useSearchParams();
  const initialReference = params.get('referenceId') || '';
  const [referenceType, setReferenceType] = useState('TRANSACTION_PARTICIPANT');
  const [referenceId, setReferenceId] = useState(initialReference);
  const [error, setError] = useState('');
  const [submitted, setSubmitted] = useState<{ id: string; type: string } | null>(UUID_PATTERN.test(initialReference) ? { id: initialReference, type: 'TRANSACTION_PARTICIPANT' } : null);
  const [page, setPage] = useState(0);
  const [selectedId, setSelectedId] = useState('');
  const result = useQuery({
    queryKey: ['fee-calculations', submitted?.id, submitted?.type, page],
    queryFn: () => listFeeCalculations(submitted!.id, submitted!.type, page),
    enabled: Boolean(submitted), retry: false,
  });
  const records = result.data?.content ?? [];
  const selected = records.find((record) => record.feeCalculationId === selectedId) ?? records[0];

  /** Validate the reference before loading the first page of matching history. */
  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = referenceId.trim();
    if (!UUID_PATTERN.test(id)) {
      setError('Enter a valid reference ID in UUID format.');
      setSubmitted(null);
      return;
    }
    setError('');
    setPage(0);
    setSelectedId('');
    // Repeat searches for the same reference refresh the service results.
    if (submitted?.id === id && submitted.type === referenceType && page === 0) void result.refetch();
    else setSubmitted({ id, type: referenceType });
  }

  return <Box>
    <Typography variant="h4" component="h1" sx={{ mb: 0.75 }}>Fee calculation history</Typography>
    <Typography color="text.secondary" sx={{ mb: 2.5 }}>Look up exchange, deposit, transfer and withdrawal calculations. See Revenue for confirmed Wallet postings.</Typography>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) 340px' }, gap: 2.5, alignItems: 'start' }}>
      <Stack spacing={2.5} sx={{ minWidth: 0 }}>
        <Card variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
          <Typography component="h2" variant="h6" sx={{ mb: 0.5 }}>Find calculations</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Search by reference type and ID. Exchange participant fees use the transaction ID.</Typography>
          <Box component="form" onSubmit={handleSearch}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'flex-start' }}>
              <FormControl size="small" sx={{ minWidth: { xs: '100%', md: 220 } }}>
                <InputLabel id="fee-history-reference-type">Reference type</InputLabel>
                <Select labelId="fee-history-reference-type" value={referenceType} label="Reference type"
                  onChange={(event) => { setReferenceType(event.target.value); setSubmitted(null); setSelectedId(''); }}>
                  {referenceTypes.map((type) => <MenuItem key={type.value} value={type.value}>{type.label}</MenuItem>)}
                </Select>
              </FormControl>
              <TextField label="Reference ID" size="small" fullWidth required value={referenceId} error={Boolean(error)} helperText={error || 'Enter a UUID.'}
                onChange={(event) => { setReferenceId(event.target.value); setError(''); setSubmitted(null); setSelectedId(''); }} />
              <Button type="submit" variant="contained" startIcon={<SearchRoundedIcon />} sx={{ minWidth: 175 }}>Find calculations</Button>
            </Stack>
          </Box>
        </Card>

        <Card variant="outlined" sx={{ minWidth: 0 }}>
          <Box sx={{ p: { xs: 2, md: 2.5 } }}>
            <Typography component="h2" variant="h6">Search results</Typography>
            {!submitted && <Typography variant="body2" color="text.secondary">Enter a reference to find calculations.</Typography>}
            {submitted && result.isFetching && <LoadingStatus label="Loading calculations…" />}
            {submitted && result.isError && !result.isFetching && <Alert severity="error" sx={{ mt: 1 }}>
              {result.error instanceof Error ? result.error.message : 'Unable to load fee calculations.'} <Button size="small" onClick={() => void result.refetch()}>Retry</Button>
            </Alert>}
            {submitted && result.isSuccess && !result.isFetching && <Typography variant="body2" color="text.secondary">
              {result.data.totalElements} calculation{result.data.totalElements === 1 ? '' : 's'} found.
            </Typography>}
          </Box>
          {submitted && result.isSuccess && !result.isFetching && (records.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ px: 2.5, pb: 2.5 }}>No calculations found for this reference.</Typography>
          ) : <>
            <TableContainer><Table aria-label="Fee calculations" sx={{ minWidth: 850 }}>
              <TableHead><TableRow><TableCell>Calculated at</TableCell><TableCell>Participant</TableCell><TableCell>Fee type</TableCell><TableCell>Gross amount</TableCell><TableCell>Fee</TableCell><TableCell>Status</TableCell><TableCell>Version</TableCell><TableCell align="right">Action</TableCell></TableRow></TableHead>
              <TableBody>{records.map((record) => <TableRow key={record.feeCalculationId} selected={record.feeCalculationId === selected?.feeCalculationId}>
                <TableCell>{new Date(record.calculatedAt).toLocaleString()}</TableCell>
                <TableCell>{record.participantRole || 'Not recorded'}</TableCell><TableCell>{record.feeType}</TableCell>
                <TableCell>{record.grossAmount}</TableCell><TableCell>{record.feeAmount} {record.feeCurrency}</TableCell>
                <TableCell><Chip size="small" label={record.status} variant="outlined" /></TableCell>
                <TableCell>{record.feeConfigVersion ?? 'Not recorded'}</TableCell><TableCell align="right"><Button size="small" onClick={() => setSelectedId(record.feeCalculationId)} aria-label={`View calculation ${record.feeCalculationId}`}>View</Button></TableCell>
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
            ['Fee', `${selected.feeAmount} ${selected.feeCurrency}`], ['Net amount', selected.netAmount],
            ['Total debit amount', selected.totalDebitAmount ?? 'Not recorded'], ['Configuration ID', selected.feeConfigId ?? 'Not recorded'],
            ['Configuration version', selected.feeConfigVersion ?? 'Not recorded'],
          ].map(([label, value]) => <Box key={label}><Typography variant="caption" color="text.secondary">{label}</Typography>
            <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{value}</Typography></Box>)}
        </Stack> : <Typography variant="body2" color="text.secondary">Select a calculation to see its details.</Typography>}
      </Card>
    </Box>
  </Box>;
}
