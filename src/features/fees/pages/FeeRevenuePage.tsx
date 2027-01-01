import { useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Alert, Box, Button, Card, MenuItem, Stack, Table, TableBody, TableCell, TableContainer,
  TableFooter, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { DashboardApiError } from '../../../shared/http/apiErrors';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { categories, getRevenue, type Category, type RevenueFilters } from '../api/revenueApi';

const groupDigits = new Intl.NumberFormat('en-CA');

/** Group whole digits only. Wallet's original fractional digits remain intact, including historical values. */
function formatRevenue(amount: string) {
  const [whole, fraction] = amount.split('.');
  return groupDigits.format(BigInt(whole)) + (fraction ? '.' + fraction : '');
}

/** Display one verified report. Recheck the browser session after a denial in the authenticated workspace. */
export default function FeeRevenuePage({ recheck }: { recheck?: () => void }) {
  const [currency, setCurrency] = useState('');
  const [category, setCategory] = useState<Category | ''>('');
  const [filters, setFilters] = useState<RevenueFilters>({});
  const report = useQuery({
    queryKey: ['wallet-revenue', filters], queryFn: ({ signal }) => getRevenue(filters, signal),
    retry: false, gcTime: 0, networkMode: 'always',
  });
  const failure = report.error instanceof DashboardApiError ? report.error : null;
  useEffect(() => {
    if (failure?.status === 401 || failure?.status === 403 || failure?.code === 'SESSION_UNAVAILABLE') recheck?.();
  }, [failure, recheck]);
  const invalid = currency !== '' && !/^[A-Z]{3}$/.test(currency);

  /** Refresh even when an operator reapplies the same filter after a refund. */
  function apply(event: FormEvent) {
    event.preventDefault();
    if (invalid || report.isFetching) return;
    const next = { currency: currency || undefined, category: category || undefined };
    if (next.currency === filters.currency && next.category === filters.category) void report.refetch();
    else setFilters(next);
  }

  return <Stack spacing={2.5}>
    <Box>
      <Typography variant="h4" component="h1" sx={{ mb: 0.75 }}>Fee revenue</Typography>
      <Typography color="text.secondary">All confirmed Wallet postings and reversals. Pending charges, holds and waivers are excluded.</Typography>
    </Box>
    <Card component="form" variant="outlined" onSubmit={apply} sx={{ p: 2.5 }}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'flex-start' }}>
        <TextField size="small" label="Currency" placeholder="All currencies" value={currency}
          slotProps={{ htmlInput: { maxLength: 3 } }} onChange={e => setCurrency(e.target.value.toUpperCase())}
          error={invalid} helperText={invalid ? 'Enter a three-letter code or leave blank.' : undefined} />
        <TextField select size="small" label="Revenue category" value={category || 'ALL'} sx={{ minWidth: 220 }}
          onChange={e => setCategory(e.target.value === 'ALL' ? '' : e.target.value as Category)}>
          <MenuItem value="ALL">All categories</MenuItem>
          {Object.entries(categories).map(([code, name]) => <MenuItem key={code} value={code}>{name}</MenuItem>)}
        </TextField>
        <Button type="submit" variant="contained" disabled={invalid || report.isFetching}>Apply</Button>
        <Button disabled={report.isFetching} onClick={() => void report.refetch()}>Refresh</Button>
      </Stack>
    </Card>
    {report.isFetching ? <LoadingStatus label="Loading revenue…" /> : report.isError ?
      <Alert severity="error">
        {failure?.status === 401 || failure?.status === 403
          ? 'Revenue access could not be verified.'
          : 'Revenue unavailable. Refresh to try again.'}
        {failure?.correlationId && ' Reference ' + failure.correlationId}
      </Alert> :
      report.data?.map(row => <Card key={row.currency} component="section" variant="outlined">
        <Stack direction="row" alignItems="baseline" justifyContent="space-between" flexWrap="wrap" gap={1} sx={{ p: 2.5 }}>
          <Typography component="h2" variant="h6">{row.currency} · {filters.category ? categories[filters.category] : 'All fees'}</Typography>
          <Typography variant="body2" color="text.secondary">Updated {new Date(report.dataUpdatedAt).toLocaleString()}</Typography>
        </Stack>
        <TableContainer>
          <Table aria-label={row.currency + ' fee revenue'} sx={{ minWidth: 540, fontVariantNumeric: 'tabular-nums' }}>
            <TableHead><TableRow><TableCell>Category</TableCell><TableCell align="right">Collected</TableCell>
              <TableCell align="right">Reversed</TableCell><TableCell align="right">Net revenue</TableCell></TableRow></TableHead>
            <TableBody>{row.categories.map(item => <TableRow key={item.category}>
              <TableCell component="th" scope="row">{categories[item.category]}</TableCell>
              <TableCell align="right">{formatRevenue(item.collected)}</TableCell>
              <TableCell align="right">{formatRevenue(item.reversed)}</TableCell>
              <TableCell align="right">{formatRevenue(item.net)}</TableCell>
            </TableRow>)}</TableBody>
            <TableFooter><TableRow sx={{ bgcolor: 'action.hover', '& > .MuiTableCell-root': { fontWeight: 700, color: 'text.primary', fontSize: '0.95rem' } }}>
              <TableCell component="th" scope="row">{filters.category ? 'Filtered total' : 'Total fee revenue'} ({row.currency})</TableCell>
              <TableCell align="right">{formatRevenue(row.collected)}</TableCell>
              <TableCell align="right">{formatRevenue(row.reversed)}</TableCell>
              <TableCell align="right">{formatRevenue(row.net)}</TableCell>
            </TableRow></TableFooter>
          </Table>
        </TableContainer>
      </Card>)}
  </Stack>;
}
