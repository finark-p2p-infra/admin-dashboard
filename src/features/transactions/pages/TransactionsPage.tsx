import { useState, type FormEvent } from 'react';
import { useExchangePermission, useExchangeRead } from '../../exchanges/ExchangeAccess';
import { useSearchParams } from 'react-router-dom';
import { Alert, Box, Button, Card, Chip, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import DateTimeField from '../../../shared/components/DateTimeField';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { searchTransactions, transactionHistory, type TransactionFilters } from '../api/transactionsApi';
import ParticipantFees from '../../fees/components/ParticipantFees';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const statuses = ['INITIATED', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED'];
/** Search transaction records and open history for the transaction selected in the URL. */
export default function TransactionsPage() {
  const [params, setParams] = useSearchParams();
  const [userId, setUserId] = useState('');
  const [status, setStatus] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [filters, setFilters] = useState<TransactionFilters>({ page: 0 });
  const [error, setError] = useState('');
  const requestedId = params.get('transactionId') ?? '';
  const selectedId = uuid.test(requestedId) ? requestedId.toLowerCase() : '';
  const showFees = useExchangePermission('fees');
  const results = useExchangeRead('transactions', ['admin-transactions', filters], signal => searchTransactions(filters, signal));
  const selected = results.data?.content.find((item) => item.transactionId === selectedId);
  const history = useExchangeRead('transactions', ['admin-transaction-history', selectedId],
    signal => transactionHistory(selectedId, signal), Boolean(selectedId));

  /** Update the shareable history selection without changing other URL parameters. */
  function selectTransaction(transactionId: string) {
    if (transactionId === requestedId) return;
    const next = new URLSearchParams(params);
    if (transactionId) next.set('transactionId', transactionId); else next.delete('transactionId');
    setParams(next);
  }
  /** Validate filters, clear the history selection and start a fresh search. */
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const user = userId.trim();
    if (user && !uuid.test(user)) { setError('Enter a valid user ID in UUID format.'); return; }
    const start = from ? new Date(from) : null, end = to ? new Date(to) : null;
    if ((start && !Number.isFinite(start.getTime())) || (end && !Number.isFinite(end.getTime())) || (start && end && start > end)) {
      setError('Enter a valid date range with the start before the end.'); return;
    }
    const next = { page: 0, userId: user || undefined, status: status || undefined, fromDate: start?.toISOString(), toDate: end?.toISOString() };
    setError(''); selectTransaction('');
    if (JSON.stringify(filters) === JSON.stringify(next)) void results.refetch(); else setFilters(next);
  }
  /** Change result pages and clear the selected record to avoid displaying stale history. */
  function movePage(page: number) { selectTransaction(''); setFilters((current) => ({ ...current, page })); }
  return <Box>
    <Typography variant="h4" component="h1" sx={{ mb: 0.75 }}>Transactions</Typography>
    <Typography color="text.secondary" sx={{ mb: 2.5 }}>Find settlement transactions and review their status history.</Typography>
    <Card variant="outlined" sx={{ p: 2.5, mb: 2.5 }}>
      <Typography component="h2" variant="h6" sx={{ mb: 1 }}>Search transactions</Typography>
      <Box component="form" onSubmit={search}>
        <Box sx={{
          display: 'grid',
          gridTemplateColumns: {
            xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))',
            xl: 'minmax(180px, 1.15fr) minmax(140px, 0.85fr) repeat(2, minmax(190px, 1fr)) auto',
          },
          alignItems: 'start', gap: 1.5,
        }}>
          <TextField label="User ID" value={userId} onChange={(e) => setUserId(e.target.value)} size="small" fullWidth helperText="Optional UUID of either participant" />
          <TextField select label="Status" value={status} onChange={(e) => setStatus(e.target.value)} size="small" fullWidth>
            <MenuItem value="">All statuses</MenuItem>{statuses.map((item) => <MenuItem value={item} key={item}>{item}</MenuItem>)}
          </TextField>
          <DateTimeField label="From" value={from} onChange={setFrom} size="small" />
          <DateTimeField label="To" value={to} onChange={setTo} size="small" />
          <Button type="submit" variant="contained" sx={{ minWidth: 100, minHeight: 40, justifySelf: 'start' }}>Search</Button>
        </Box>
        {error && <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert>}
      </Box>
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>The service currently supports user, status and date filters. Reference and transaction ID search are not available.</Typography>
    </Card>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0,1fr)', lg: 'minmax(0,1fr) 360px' }, gap: 2.5, alignItems: 'start' }}>
      <Card variant="outlined" sx={{ minWidth: 0 }}>
        <Box sx={{ p: 2.5 }}><Typography component="h2" variant="h6">Results</Typography>
          {results.isFetching && <LoadingStatus label="Loading transactions…" />}
          {results.isError && <Alert severity="error">{results.error instanceof Error ? results.error.message : 'Unable to load transactions.'} <Button onClick={() => void results.refetch()}>Retry</Button></Alert>}
          {results.isSuccess && <Typography variant="body2" color="text.secondary">{results.data.totalElements} transactions found</Typography>}
        </Box>
        {results.isSuccess && <>
          {results.data.content.length === 0 ? <Typography sx={{ px: 2.5, pb: 2.5 }} color="text.secondary">No transactions match these filters.</Typography> :
          <TableContainer><Table aria-label="Transactions" sx={{ minWidth: 760 }}><TableHead><TableRow><TableCell>Reference</TableCell><TableCell>Status</TableCell><TableCell>Created</TableCell><TableCell>Match ID</TableCell><TableCell align="right">Action</TableCell></TableRow></TableHead>
            <TableBody>{results.data.content.map((item) => <TableRow key={item.transactionId} selected={selectedId === item.transactionId}>
              <TableCell>{item.transactionRef}</TableCell><TableCell><Chip size="small" label={item.status} variant="outlined" /></TableCell><TableCell>{new Date(item.createdAt).toLocaleString()}</TableCell><TableCell>{item.matchId}</TableCell>
              <TableCell align="right"><Button size="small" onClick={() => selectTransaction(item.transactionId)} aria-label={`View history for ${item.transactionRef}`}>View</Button></TableCell>
            </TableRow>)}</TableBody></Table></TableContainer>}
          <Stack direction="row" alignItems="center" spacing={1} sx={{ p: 2 }}><Button disabled={results.data.first || results.isFetching} onClick={() => movePage(filters.page - 1)}>Previous</Button><Typography variant="body2">Page {results.data.page + 1} of {Math.max(results.data.totalPages, 1)}</Typography><Button disabled={results.data.last || results.isFetching} onClick={() => movePage(filters.page + 1)}>Next</Button></Stack>
        </>}
      </Card>
      <Card variant="outlined" sx={{ p: 2.5, minWidth: 0 }}><Typography component="h2" variant="h6">Transaction history</Typography>
        {!selectedId ? <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Select a transaction to inspect its history.</Typography> : <>
          {selected && <Typography fontWeight={700} sx={{ mt: 1, overflowWrap: 'anywhere' }}>{selected.transactionRef}</Typography>}
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>ID: {selectedId}</Typography>
          {selected && <>
            <Typography variant="body2" sx={{ mt: 1 }}>Status: {selected.status}</Typography>
            <Typography variant="body2">Creator debit: {selected.creatorDebitAmount}</Typography>
            <Typography variant="body2">Matcher debit: {selected.matcherDebitAmount}</Typography>
            <Typography variant="caption" color="text.secondary">Currency details are not included in this API response.</Typography>
          </>}
          {showFees && (selected || history.isSuccess) && <ParticipantFees transactionId={selectedId} />}
          {history.isFetching && <LoadingStatus label="Loading history…" />}
          {history.isError && <Alert severity="error" sx={{ mt: 2 }}>{history.error instanceof Error ? history.error.message : 'Unable to load history.'} <Button onClick={() => void history.refetch()}>Retry</Button></Alert>}
          {history.isSuccess && <Stack spacing={1.5} sx={{ mt: 2 }}>{history.data.length ? history.data.map((item) => <Box key={item.historyId} sx={{ borderLeft: 2, borderColor: 'primary.main', pl: 1.5 }}><Typography variant="body2" fontWeight={700}>{item.previousStatus ? `${item.previousStatus} → ` : ''}{item.newStatus}</Typography><Typography variant="caption" color="text.secondary">{new Date(item.createdAt).toLocaleString()}</Typography>{item.reason && <Typography variant="body2">{item.reason}</Typography>}</Box>) : <Typography variant="body2" color="text.secondary">No history recorded.</Typography>}</Stack>}
        </>}
      </Card>
    </Box>
  </Box>;
}
