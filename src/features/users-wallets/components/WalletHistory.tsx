import { useId, useState } from 'react';
import { useAdminRead } from '../../../shared/http/AdminReadAccess';
import { rehearsal } from '../../../shared/fullAmount';
import { Alert, Box, Button, Card, Stack, Tab, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Tabs, Typography } from '@mui/material';
import { parseLosslessJson } from '../../fees/api/feesApi';
import { adminGet, apiRequest } from '../../../shared/http/apiErrors';
import { ApiError, walletGrants, walletPath, withReference } from '../api/usersApi';
import { displayAmount, type MinorUnits } from '../../../shared/utils/matchAmount';

const balanceLabels = { AVAILABLE: 'Available Balance', RESERVED: 'Reserved Balance' };
const balanceDecimal = /^(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
type BalanceType = keyof typeof balanceLabels;
interface Entry {
  ledgerEntryId: string; currency: string; entryType: string; amount: string; direction: 'IN' | 'OUT';
  referenceType: string; referenceId: string; createdAt: string; balanceType: BalanceType; balanceAfter?: string | null;
}
interface LedgerPage { content: Entry[]; page: number; size: number; totalElements: number }

/** Preserve exact movement amounts and the support trace if the ledger response cannot be verified. */
export async function loadHistory(userId: string, balanceType: BalanceType, page: number, signal?: AbortSignal): Promise<LedgerPage> {
  const params = new URLSearchParams({ affectedBalanceType: balanceType, page: String(page), size: '20' });
  const path = walletPath(userId) + '/ledger?' + params;
  const options = { service: 'Wallet' as const, parse: parseLosslessJson, error: ApiError };
  const { body, correlationId } = rehearsal ? await apiRequest(path, { ...options, expectedStatus: 200 })
    : await adminGet(path, options, signal);
  const value = body as { content?: Entry[]; page?: string; size?: string; totalElements?: string };
  if (!Array.isArray(value?.content) || value.content.length > 20 || Number(value.page) !== page
      || Number(value.size) !== 20 || !Number.isSafeInteger(Number(value.totalElements)) || !value.content.every(entry => entry && entry.balanceType === balanceType &&
      typeof entry.ledgerEntryId === 'string' && typeof entry.amount === 'string' && balanceDecimal.test(entry.amount) &&
      typeof entry.currency === 'string' && /^[A-Z]{3}$/.test(entry.currency) && typeof entry.createdAt === 'string' &&
      (entry.direction === 'IN' || entry.direction === 'OUT') &&
      (entry.balanceAfter == null || (typeof entry.balanceAfter === 'string' && balanceDecimal.test(entry.balanceAfter)))) ||
      ![value.page, value.size, value.totalElements].every(n => typeof n === 'string' && /^\d+$/.test(n))) {
    throw new ApiError('Invalid wallet history response.', undefined, undefined, undefined, correlationId);
  }
  return { content: value.content, page: Number(value.page), size: Number(value.size), totalElements: Number(value.totalElements) };
}

/** Show both ledgers with currency precision where available and retain any historical residuals. */
export default function WalletHistory({ userId, units }: { userId: string; units?: MinorUnits }) {
  const tabId = useId();
  const [{ balanceType, page }, setSelection] = useState<{ balanceType: BalanceType; page: number }>({ balanceType: 'AVAILABLE', page: 0 });
  const query = useAdminRead(walletGrants.ledger, ['wallet-history', userId, { affectedBalanceType: balanceType, page }],
    signal => loadHistory(userId, balanceType, page, signal));
  const data = query.isError || query.isFetching ? undefined : query.data;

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
          {withReference('Unable to load wallet history.', query.error)}
        </Alert>}
        {data && (data.content.length === 0 ? <Typography color="text.secondary" sx={{ p: 3 }}>No entries for this balance.</Typography> :
          <TableContainer>
            <Table aria-label={`${balanceLabels[balanceType]} history`}>
              <TableHead><TableRow>
                {['Date', 'Type', 'Reference', 'Direction'].map(label => <TableCell key={label} scope="col">{label}</TableCell>)}
                <TableCell scope="col" align="right">Amount</TableCell>
                <TableCell scope="col" align="right">Balance</TableCell>
              </TableRow></TableHead>
              <TableBody>{data.content.map(entry => <TableRow key={entry.ledgerEntryId}>
                <TableCell>{new Date(entry.createdAt).toLocaleString()}</TableCell>
                <TableCell>{entry.entryType}</TableCell>
                <TableCell sx={{ overflowWrap: 'anywhere' }}>{entry.referenceType}: {entry.referenceId}</TableCell>
                <TableCell>{entry.direction}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{displayAmount(entry.amount, units?.[entry.currency])} {entry.currency}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                  {entry.balanceAfter == null ? 'Unavailable' : displayAmount(entry.balanceAfter, units?.[entry.currency]) + ' ' + entry.currency}
                </TableCell>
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
