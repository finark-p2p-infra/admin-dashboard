import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Box, Button, Card, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, Typography } from '@mui/material';
import { parseLosslessJson } from '../../fees/api/feesApi';

const balanceLabels = { AVAILABLE: 'Available Balance', RESERVED: 'Reserved Balance' };
type BalanceType = keyof typeof balanceLabels;
interface Entry {
  ledgerEntryId: string; currency: string; entryType: string; amount: string; direction: string;
  referenceType: string; referenceId: string; createdAt: string; balanceType: BalanceType;
}
interface LedgerPage { content: Entry[]; page: number; size: number; totalElements: number }

/** Retrieve a page already filtered by Wallet for the requested balance, preserving decimal amounts. */
async function loadHistory(userId: string, balanceType: BalanceType, page: number): Promise<LedgerPage> {
  const params = new URLSearchParams({ balanceType, page: String(page), size: '20' });
  const response = await fetch(`/internal/wallets/users/${encodeURIComponent(userId)}/ledger?${params}`);
  if (!response.ok) throw new Error(`Wallet history unavailable (${response.status}).`);
  const value = parseLosslessJson(await response.text()) as { content?: Entry[]; page?: string; size?: string; totalElements?: string };
  if (!Array.isArray(value?.content) || !value.content.every(entry => entry && entry.balanceType === balanceType &&
      typeof entry.ledgerEntryId === 'string' && typeof entry.amount === 'string' && typeof entry.createdAt === 'string') ||
      ![value.page, value.size, value.totalElements].every(n => typeof n === 'string' && /^\d+$/.test(n))) {
    throw new Error('Invalid wallet history response.');
  }
  return { content: value.content, page: Number(value.page), size: Number(value.size), totalElements: Number(value.totalElements) };
}

/** Default to available balance activity and fetch a separate ledger page for each tab. */
export default function WalletHistory({ userId }: { userId: string }) {
  const tabId = useId();
  const [{ balanceType, page }, setSelection] = useState<{ balanceType: BalanceType; page: number }>({ balanceType: 'AVAILABLE', page: 0 });
  const query = useQuery({
    queryKey: ['wallet-history', userId, balanceType, page],
    queryFn: () => loadHistory(userId, balanceType, page),
    retry: false,
  });
  const data = query.data;

  return <Card variant="outlined" component="section" aria-labelledby={`${tabId}-heading`} sx={{ mt: 2.5 }}>
    <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} gap={{ sm: 3 }} sx={{ px: 3, pt: 1.5, borderBottom: 1, borderColor: 'divider' }}>
      <Typography id={`${tabId}-heading`} variant="h6" component="h2">Wallet history</Typography>
      <Tabs aria-labelledby={`${tabId}-heading`} value={balanceType} variant="scrollable"
        onChange={(_, type: BalanceType) => setSelection({ balanceType: type, page: 0 })}>
        {Object.entries(balanceLabels).map(([type, label]) => <Tab
          key={type} id={`${tabId}-${type}`} aria-controls={`${tabId}-${type}-entries`} value={type} label={label}
        />)}
      </Tabs>
    </Stack>

    {Object.keys(balanceLabels).map(type => <Box key={type} role="tabpanel" hidden={type !== balanceType}
      id={`${tabId}-${type}-entries`} aria-labelledby={`${tabId}-${type}`}>
      {type === balanceType && <>
        {query.isLoading && <Typography sx={{ p: 3 }}>Loading wallet history…</Typography>}
        {query.isError && <Alert severity="error" sx={{ m: 3 }}
          action={<Button color="inherit" onClick={() => void query.refetch()}>Retry</Button>}>
          Unable to load wallet history.
        </Alert>}
        {data && (data.content.length === 0 ? <Typography color="text.secondary" sx={{ p: 3 }}>No entries for this balance.</Typography> :
          <TableContainer>
            <Table aria-label={`${balanceLabels[balanceType]} history`}>
              <TableHead><TableRow>{['Date', 'Type', 'Reference', 'Direction', 'Amount'].map(label => <TableCell key={label} scope="col">{label}</TableCell>)}</TableRow></TableHead>
              <TableBody>{data.content.map(entry => <TableRow key={entry.ledgerEntryId}>
                <TableCell>{new Date(entry.createdAt).toLocaleString()}</TableCell>
                <TableCell>{entry.entryType}</TableCell>
                <TableCell sx={{ overflowWrap: 'anywhere' }}>{entry.referenceType}: {entry.referenceId}</TableCell>
                <TableCell>{entry.direction}</TableCell>
                <TableCell>{entry.amount} {entry.currency}</TableCell>
              </TableRow>)}</TableBody>
            </Table>
          </TableContainer>)}
        {data && data.totalElements > data.size && <Stack direction="row" spacing={2} alignItems="center" sx={{ p: 2 }}>
          <Button disabled={page === 0 || query.isFetching} onClick={() => setSelection({ balanceType, page: page - 1 })}>Previous</Button>
          <Typography>Page {page + 1}</Typography>
          <Button disabled={(page + 1) * data.size >= data.totalElements || query.isFetching}
            onClick={() => setSelection({ balanceType, page: page + 1 })}>Next</Button>
        </Stack>}
      </>}
    </Box>)}
  </Card>;
}
