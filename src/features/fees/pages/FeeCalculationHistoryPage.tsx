import { useState, type FormEvent } from 'react';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import {
  Alert, Box, Button, Card, Chip, FormControl, InputLabel, MenuItem, Select, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';

type ReferenceType = 'TRANSACTION' | 'TRANSFER';
type SampleCalculation = {
  id: string;
  referenceId: string;
  referenceType: ReferenceType;
  calculatedAt: string;
  feeType: string;
  gross: string;
  fee: string;
  net: string;
  feeCurrency: string;
  configVersion: number;
  status: 'Previewed' | 'Locked';
};

const SAMPLE_REFERENCE = '8a97ce10-632d-4c22-a999-8a39e88c7d11';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sampleCalculations: SampleCalculation[] = [
  { id: 'fee-sample-1', referenceId: SAMPLE_REFERENCE, referenceType: 'TRANSACTION',
    calculatedAt: 'Oct 21, 2026, 10:35 AM', feeType: 'Transaction', gross: '100.0000 CAD',
    fee: '1.0000 CAD', net: '99.0000 CAD', feeCurrency: 'CAD', configVersion: 1, status: 'Locked' },
  { id: 'fee-sample-2', referenceId: SAMPLE_REFERENCE, referenceType: 'TRANSACTION',
    calculatedAt: 'Oct 21, 2026, 10:30 AM', feeType: 'Transaction', gross: '100.0000 CAD',
    fee: '1.0000 CAD', net: '99.0000 CAD', feeCurrency: 'CAD', configVersion: 1, status: 'Previewed' },
];

/** Look up illustrative fee calculations locally by their reference type and ID. */
export default function FeeCalculationHistoryPage() {
  const [referenceType, setReferenceType] = useState<ReferenceType>('TRANSACTION');
  const [referenceId, setReferenceId] = useState('');
  const [error, setError] = useState('');
  const [results, setResults] = useState<SampleCalculation[] | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const selected = results?.find((result) => result.id === selectedId);

  /** Validate the reference and filter only the local demonstration records. */
  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = referenceId.trim();
    if (!UUID_PATTERN.test(normalized)) {
      setError('Enter a valid reference ID in UUID format.');
      setResults(null);
      setSelectedId('');
      return;
    }
    const found = sampleCalculations.filter((item) =>
      item.referenceType === referenceType && item.referenceId.toLowerCase() === normalized.toLowerCase());
    setError('');
    setResults(found);
    setSelectedId(found[0]?.id ?? '');
  }

  /** Fill a known fictional reference so the history layout can be explored. */
  function useExampleReference() {
    setReferenceType('TRANSACTION');
    setReferenceId(SAMPLE_REFERENCE);
    setError('');
    setResults(null);
    setSelectedId('');
  }

  return <Box>
    <Typography variant="h4" component="h1" sx={{ mb: 0.75 }}>Fee calculation history</Typography>
    <Typography color="text.secondary" sx={{ mb: 2.5 }}>Look up calculations for a transaction or transfer.</Typography>
    <Alert severity="info" sx={{ mb: 2.5 }}>
      Sample data only. These calculations are fictional and are not loaded from the Fee service.
    </Alert>

    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) 340px' }, gap: 2.5, alignItems: 'start' }}>
      <Stack spacing={2.5} sx={{ minWidth: 0 }}>
        <Card variant="outlined" sx={{ p: { xs: 2, md: 2.5 } }}>
          <Typography component="h2" variant="h6" sx={{ mb: 0.5 }}>Find calculations</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Search by reference type and ID.</Typography>
          <Box component="form" onSubmit={handleSearch}>
            <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'flex-start' }}>
              <FormControl size="small" sx={{ minWidth: { xs: '100%', md: 170 } }}>
                <InputLabel id="fee-history-reference-type">Reference type</InputLabel>
                <Select labelId="fee-history-reference-type" value={referenceType} label="Reference type"
                  onChange={(event) => { setReferenceType(event.target.value as ReferenceType); setResults(null); setSelectedId(''); }}>
                  <MenuItem value="TRANSACTION">Transaction</MenuItem>
                  <MenuItem value="TRANSFER">Transfer</MenuItem>
                </Select>
              </FormControl>
              <TextField label="Reference ID" size="small" fullWidth required value={referenceId} error={Boolean(error)} helperText={error || 'Enter a UUID.'}
                onChange={(event) => { setReferenceId(event.target.value); setError(''); setResults(null); setSelectedId(''); }} />
              <Button type="submit" variant="contained" startIcon={<SearchRoundedIcon />} sx={{ minWidth: 175 }}>Find calculations</Button>
            </Stack>
          </Box>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }} sx={{ mt: 1.5 }}>
            <Typography variant="body2" color="text.secondary">Try a fictional transaction reference.</Typography>
            <Button size="small" onClick={useExampleReference}>Use example reference</Button>
          </Stack>
        </Card>

        <Card variant="outlined" sx={{ minWidth: 0 }}>
          <Box sx={{ p: { xs: 2, md: 2.5 } }}>
            <Typography component="h2" variant="h6">Search results</Typography>
            <Typography variant="body2" color="text.secondary">{results === null ? 'Enter a reference to see sample calculations.' : `${results.length} sample calculation${results.length === 1 ? '' : 's'} found.`}</Typography>
          </Box>
          {results !== null && (results.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ px: 2.5, pb: 2.5 }}>No sample calculations found for this reference.</Typography>
          ) : <TableContainer>
            <Table aria-label="Sample fee calculations" sx={{ minWidth: 750 }}>
              <TableHead><TableRow><TableCell>Calculated at</TableCell><TableCell>Fee type</TableCell><TableCell>Gross amount</TableCell><TableCell>Fee</TableCell><TableCell>Net amount</TableCell><TableCell>Status</TableCell><TableCell>Version</TableCell><TableCell align="right">Action</TableCell></TableRow></TableHead>
              <TableBody>{results.map((result) => <TableRow key={result.id} selected={result.id === selectedId}>
                <TableCell>{result.calculatedAt}</TableCell><TableCell>{result.feeType}</TableCell><TableCell>{result.gross}</TableCell><TableCell>{result.fee}</TableCell><TableCell>{result.net}</TableCell>
                <TableCell><Chip size="small" label={result.status} color={result.status === 'Locked' ? 'success' : 'primary'} variant="outlined" /></TableCell>
                <TableCell>{result.configVersion}</TableCell><TableCell align="right"><Button size="small" onClick={() => setSelectedId(result.id)} aria-label={`View ${result.status.toLowerCase()} calculation`}>View</Button></TableCell>
              </TableRow>)}</TableBody>
            </Table>
          </TableContainer>)}
        </Card>
      </Stack>

      <Card variant="outlined" component="aside" sx={{ p: { xs: 2, md: 2.5 } }} aria-label="Calculation details">
        <Typography component="h2" variant="h6" sx={{ mb: 1 }}>Calculation details</Typography>
        {selected ? <Stack spacing={1.5}>
          <Chip label={selected.status} size="small" color={selected.status === 'Locked' ? 'success' : 'primary'} variant="outlined" sx={{ alignSelf: 'flex-start' }} />
          <Box><Typography variant="caption" color="text.secondary">Reference ID</Typography><Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{selected.referenceId}</Typography></Box>
          <Box><Typography variant="caption" color="text.secondary">Reference type</Typography><Typography variant="body2">{selected.referenceType === 'TRANSACTION' ? 'Transaction' : 'Transfer'}</Typography></Box>
          <Box><Typography variant="caption" color="text.secondary">Fee currency</Typography><Typography variant="body2">{selected.feeCurrency}</Typography></Box>
          <Box><Typography variant="caption" color="text.secondary">Configuration version</Typography><Typography variant="body2">{selected.configVersion}</Typography></Box>
        </Stack> : <Typography variant="body2" color="text.secondary">Select a calculation to see its details.</Typography>}
      </Card>
    </Box>
  </Box>;
}
