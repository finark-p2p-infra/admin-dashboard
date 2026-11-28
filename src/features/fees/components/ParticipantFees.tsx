import { useQuery } from '@tanstack/react-query';
import { Alert, Box, Button, Divider, Stack, Typography } from '@mui/material';
import { parseLosslessJson } from '../api/feesApi';
import { Link } from 'react-router-dom';

interface Fee { transactionId: string; userId: string; status: string; feeAmount: string | null; feeCurrency: string | null; deductionSource: string | null }
interface Participant { role: string; fee: Fee }

/** Load both participant fees from the internal admin contract without rounding amounts. */
async function loadParticipantFees(transactionId: string): Promise<Participant[]> {
  const response = await fetch(`/internal/admin/transactions/${encodeURIComponent(transactionId)}/participant-fees`);
  if (!response.ok) throw new Error(`Unable to load participant fees (${response.status}).`);
  const value = parseLosslessJson(await response.text());
  if (!Array.isArray(value) || value.length !== 2 || !value.every((item: Participant) =>
    item && ['CREATOR', 'MATCHER'].includes(item.role) && item.fee && item.fee.transactionId === transactionId &&
    typeof item.fee.userId === 'string' && typeof item.fee.status === 'string' &&
    (item.fee.feeAmount === null || typeof item.fee.feeAmount === 'string'))) throw new Error('Invalid participant fee response.');
  return value as Participant[];
}

/** Display both fee records without treating unavailable data as a zero fee. */
export default function ParticipantFees({ transactionId }: { transactionId: string }) {
  const query = useQuery({ queryKey: ['admin-participant-fees', transactionId], queryFn: () => loadParticipantFees(transactionId), retry: false });
  return <Box sx={{ mt: 2 }}><Divider sx={{ mb: 1.5 }} /><Typography variant="subtitle1" fontWeight={700}>Participant fees</Typography>
    <Button component={Link} to={`/fees/history?referenceId=${encodeURIComponent(transactionId)}`} size="small">View calculation history</Button>
    {query.isLoading && <Typography variant="body2">Loading fees…</Typography>}
    {query.isError && <Alert severity="error">Unable to load fees. <Button onClick={() => void query.refetch()}>Retry</Button></Alert>}
    {query.data && <Stack spacing={1}>{query.data.map(({ role, fee }) => <Box key={role}>
      <Typography variant="body2" fontWeight={700}>{role === 'CREATOR' ? 'Offer creator' : 'Matcher'} · {fee.userId}</Typography>
      <Typography variant="body2">{fee.status === 'NOT_AVAILABLE' || fee.feeAmount === null ? 'Fee not available' : `${fee.feeAmount} ${fee.feeCurrency} · ${fee.deductionSource} · ${fee.status}`}</Typography>
    </Box>)}</Stack>}
  </Box>;
}
