import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import {
  Alert, Box, Button, Card, CardActionArea, Chip, Link, List, ListItem, Stack,
  Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@mui/material';
import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import { Link as RouterLink } from 'react-router-dom';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { listDeposits } from '../../deposits/api/depositsApi';
import { searchAdminExchanges } from '../../exchanges/api/adminExchangesApi';
import { searchTransactions } from '../../transactions/api/transactionsApi';
import { searchTransfers } from '../../transfers/api/transfersApi';

const failedTransferFilters = { page: 0, status: 'FAILED' };
const exchangeReviewFilters = { page: 0, size: 20, status: 'REQUIRES_REVIEW' };
const recentFilters = { page: 0 };
const dateTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const shortcuts = [
  { label: 'Review deposits', to: '/deposits' },
  { label: 'Find a transfer', to: '/transfers' },
  { label: 'Search transactions', to: '/transactions' },
  { label: 'Review exchanges', to: '/transactions/review' },
];

type ApiRead = Pick<UseQueryResult, 'isSuccess' | 'isError' | 'isPending' | 'dataUpdatedAt' | 'errorUpdatedAt'>;

/** Summarize completed Overview reads, including mixed results from the same API. */
function describeConnectivity(reads: readonly ApiRead[]) {
  const lastChecked = Math.max(...reads.map((read) => Math.max(read.dataUpdatedAt, read.errorUpdatedAt)));
  const hasSuccess = reads.some((read) => read.isSuccess);
  const hasError = reads.some((read) => read.isError);

  if (hasSuccess && hasError) return { label: 'Partial response', color: 'warning', lastChecked } as const;
  if (hasError) return { label: 'Unavailable', color: 'error', lastChecked } as const;
  if (reads.some((read) => read.isPending)) return { label: 'Checking', color: 'default', lastChecked } as const;
  return { label: 'Responding', color: 'success', lastChecked } as const;
}

/** Show work queues, recent settlement records, and the results of their API requests. */
export default function OverviewPage() {
  const depositsPending = useQuery({
    queryKey: ['admin-deposits', 'PENDING', 0], queryFn: () => listDeposits('PENDING', 0), retry: false,
  });
  const creditsPending = useQuery({
    queryKey: ['admin-deposits', 'CREDIT_PENDING', 0], queryFn: () => listDeposits('CREDIT_PENDING', 0), retry: false,
  });
  const failedTransfers = useQuery({
    queryKey: ['admin-transfers', failedTransferFilters], queryFn: () => searchTransfers(failedTransferFilters), retry: false,
  });
  const reviewExchanges = useQuery({
    queryKey: ['admin-exchanges', exchangeReviewFilters], queryFn: () => searchAdminExchanges(exchangeReviewFilters), retry: false,
  });
  const transactions = useQuery({
    queryKey: ['admin-transactions', recentFilters], queryFn: () => searchTransactions(recentFilters), retry: false,
  });

  const queues = [
    { label: 'Deposits awaiting approval', to: '/deposits?status=PENDING', query: depositsPending },
    { label: 'Wallet credits pending', to: '/deposits?status=CREDIT_PENDING', query: creditsPending },
    { label: 'Failed transfers', to: '/transfers?status=FAILED', query: failedTransfers },
    { label: 'Exchanges requiring review', to: '/transactions/review?status=REQUIRES_REVIEW', query: reviewExchanges },
  ];
  const apis = [
    { label: 'Deposit', reads: [depositsPending, creditsPending] },
    { label: 'Transfer', reads: [failedTransfers] },
    { label: 'Matching', reads: [reviewExchanges] },
    { label: 'Settlement', reads: [transactions] },
  ];
  const queries = [depositsPending, creditsPending, failedTransfers, reviewExchanges, transactions];
  const recent = transactions.data?.content.slice(0, 5) ?? [];

  /** Refresh each section independently so a failed read leaves the others available. */
  function refresh() {
    for (const query of queries) void query.refetch();
  }

  return (
    <Stack spacing={3}>
      <Stack direction="row" justifyContent="space-between" alignItems="center" gap={2}>
        <Typography variant="h4" component="h1" fontWeight={750}>Overview</Typography>
        <Button variant="outlined" startIcon={<RefreshRounded />} onClick={refresh} disabled={queries.some((query) => query.isFetching)}>
          Refresh
        </Button>
      </Stack>

      <Box component="section" aria-labelledby="overview-queues">
        <Typography id="overview-queues" variant="h6" component="h2" sx={{ mb: 1.5 }}>Needs attention</Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 2 }}>
          {queues.map(({ label, to, query }) => (
            <Card key={label} variant="outlined">
              <CardActionArea component={RouterLink} to={to} sx={{ p: 2, height: '100%', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 1 }}>
                <Stack spacing={0.75}>
                  <Typography variant="body2" color="text.secondary">{label}</Typography>
                  <Box aria-live="polite">
                    {query.isError ? <Typography color="error.main" fontWeight={600}>Unavailable</Typography>
                      : query.isPending ? <Typography color="text.secondary">Loading…</Typography>
                        : <Typography variant="h4" fontWeight={750}>{query.data?.totalElements.toLocaleString()}</Typography>}
                  </Box>
                </Stack>
                <ArrowForwardRounded fontSize="small" color="primary" aria-hidden="true" />
              </CardActionArea>
            </Card>
          ))}
        </Box>
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) minmax(300px, 0.55fr)' }, gap: 2.5, alignItems: 'start' }}>
        <Stack spacing={2.5} sx={{ minWidth: 0 }}>
          <Card component="section" aria-labelledby="overview-transactions" variant="outlined">
            <Typography id="overview-transactions" variant="h6" component="h2" sx={{ p: 2.5 }}>Recent transactions</Typography>
            {transactions.isPending && <Box sx={{ px: 2.5, pb: 2.5 }}><LoadingStatus label="Loading transactions…" /></Box>}
            {transactions.isError && (
              <Alert severity="error" sx={{ mx: 2.5, mb: 2.5 }} action={<Button color="inherit" size="small" onClick={() => void transactions.refetch()}>Retry</Button>}>
                Recent transactions are unavailable.
              </Alert>
            )}
            {transactions.isSuccess && (recent.length === 0
              ? <Typography color="text.secondary" sx={{ px: 2.5, pb: 2.5 }}>No transactions yet.</Typography>
              : <TableContainer>
                <Table size="small" aria-label="Recent transactions">
                  <TableHead><TableRow><TableCell>Reference</TableCell><TableCell>Status</TableCell><TableCell>Created</TableCell></TableRow></TableHead>
                  <TableBody>
                    {recent.map((item) => (
                      <TableRow key={item.transactionId} hover>
                        <TableCell sx={{ overflowWrap: 'anywhere' }}>
                          <Link component={RouterLink} to={`/transactions?transactionId=${item.transactionId}`} aria-label={`View history for ${item.transactionRef}`}>
                            {item.transactionRef}
                          </Link>
                        </TableCell>
                        <TableCell><Chip size="small" variant="outlined" label={item.status} /></TableCell>
                        <TableCell><time dateTime={item.createdAt}>{dateTime.format(new Date(item.createdAt))}</time></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>)}
          </Card>

          <Card component="nav" aria-labelledby="overview-shortcuts" variant="outlined" sx={{ p: 2.5 }}>
            <Typography id="overview-shortcuts" variant="h6" component="h2" sx={{ mb: 1 }}>Quick actions</Typography>
            <Stack direction="row" useFlexGap flexWrap="wrap" gap={1}>
              {shortcuts.map(({ label, to }) => <Button key={to} component={RouterLink} to={to} size="small" variant="outlined">{label}</Button>)}
            </Stack>
          </Card>
        </Stack>

        <Card component="section" aria-labelledby="overview-connectivity" variant="outlined" sx={{ p: 2.5 }}>
          <Typography id="overview-connectivity" variant="h6" component="h2">API connectivity</Typography>
          <List disablePadding aria-live="polite" sx={{ mt: 1 }}>
            {apis.map(({ label, reads }) => {
              const result = describeConnectivity(reads);
              return (
                <ListItem key={label} disableGutters sx={{ justifyContent: 'space-between', gap: 1 }}>
                  <Box>
                    <Typography variant="body2" fontWeight={600}>{label}</Typography>
                    {result.lastChecked > 0 && (
                      <Typography variant="caption" color="text.secondary" component="time" dateTime={new Date(result.lastChecked).toISOString()}>
                        {dateTime.format(result.lastChecked)}
                      </Typography>
                    )}
                  </Box>
                  <Chip size="small" variant="outlined" color={result.color} label={result.label} />
                </ListItem>
              );
            })}
          </List>
        </Card>
      </Box>
    </Stack>
  );
}
