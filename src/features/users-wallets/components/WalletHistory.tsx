import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Box, Button, Card, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { parseLosslessJson } from '../../fees/api/feesApi';

interface Entry { ledgerEntryId: string; currency: string; entryType: string; amount: string; direction: string; referenceType: string; referenceId: string; createdAt: string }
interface LedgerPage { content: Entry[]; page: number; size: number; totalElements: number }

/** Retrieve one page of the selected user's ledger with exact decimal amounts. */
async function loadHistory(userId: string, page: number): Promise<LedgerPage> {
  const response = await fetch(`/internal/wallets/users/${encodeURIComponent(userId)}/ledger?page=${page}&size=20`);
  if (!response.ok) throw new Error(`Wallet history unavailable (${response.status}).`);
  const value = parseLosslessJson(await response.text()) as { content?: Entry[]; page?: string; size?: string; totalElements?: string };
  if (!Array.isArray(value?.content) || !value.content.every(entry => entry && typeof entry.ledgerEntryId === 'string' && typeof entry.amount === 'string' && typeof entry.createdAt === 'string') ||
    ![value.page, value.size, value.totalElements].every(n => typeof n === 'string' && /^\d+$/.test(n))) throw new Error('Invalid wallet history response.');
  return { content: value.content, page: Number(value.page), size: Number(value.size), totalElements: Number(value.totalElements) };
}

/** Display paginated wallet ledger activity for the user. */
export default function WalletHistory({ userId }: { userId: string }) {
  const [page, setPage] = useState(0);
  const query = useQuery({ queryKey: ['wallet-history', userId, page], queryFn: () => loadHistory(userId, page), retry: false });
  return <Card variant="outlined" component="section" sx={{ mt: 2.5 }}><Box sx={{ p: 3 }}><Typography variant="h6" component="h2">Wallet history</Typography>
    {query.isLoading && <Typography>Loading wallet history…</Typography>}
    {query.isError && <Alert severity="error">Unable to load wallet history. <Button onClick={() => void query.refetch()}>Retry</Button></Alert>}
    {query.data && !query.data.content.length && <Typography color="text.secondary">No wallet entries found.</Typography>}</Box>
    {query.data && query.data.content.length > 0 && <TableContainer><Table aria-label="Wallet history"><TableHead><TableRow><TableCell>Date</TableCell><TableCell>Type</TableCell><TableCell>Reference</TableCell><TableCell>Direction</TableCell><TableCell>Amount</TableCell></TableRow></TableHead><TableBody>
      {query.data.content.map(entry => <TableRow key={entry.ledgerEntryId}><TableCell>{new Date(entry.createdAt).toLocaleString()}</TableCell><TableCell>{entry.entryType}</TableCell><TableCell>{entry.referenceType}: {entry.referenceId}</TableCell><TableCell>{entry.direction}</TableCell><TableCell>{entry.amount} {entry.currency}</TableCell></TableRow>)}
    </TableBody></Table></TableContainer>}
    {query.data && <Stack direction="row" spacing={2} sx={{ p: 2 }}><Button disabled={page === 0 || query.isFetching} onClick={() => setPage(page - 1)}>Previous</Button><Typography>Page {page + 1}</Typography><Button disabled={(page + 1) * query.data.size >= query.data.totalElements || query.isFetching} onClick={() => setPage(page + 1)}>Next</Button></Stack>}
  </Card>;
}
