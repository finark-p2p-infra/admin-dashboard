import { exchangeRead, transactionPath } from '../../exchanges/api/exchangeRead';
import { useExchangeRead } from '../../exchanges/ExchangeAccess';
import { Alert, Box, Button, Divider, Stack, Typography } from '@mui/material';
import { isDecimal, uuid } from '../../exchanges/api/exchangeOutcome';

interface Fee { transactionId: string; userId: string; status: string; feeAmount: string | null; feeCurrency: string | null; deductionSource: string | null }
interface Participant { role: string; fee: Fee }

/** Require one fee per role for the selected transaction, including explicit missing snapshots. */
export async function loadParticipantFees(transactionId: string, signal: AbortSignal): Promise<Participant[]> {
  if (!uuid.test(transactionId)) throw new Error('Invalid transaction ID.');
  const id = transactionId.toLowerCase();
  const { body: value } = await exchangeRead(`${transactionPath}/${id}/participant-fees`, signal);
  if (!Array.isArray(value) || value.length !== 2 || !value.every((item: Participant) =>
    item && ['CREATOR', 'MATCHER'].includes(item.role) && item.fee && item.fee.transactionId === id &&
    typeof item.fee.userId === 'string' && uuid.test(item.fee.userId) && (item.fee.status === 'NOT_AVAILABLE'
      ? item.fee.feeAmount === null && item.fee.feeCurrency === null && item.fee.deductionSource === null
      : ['SETTLED', 'QUOTED'].includes(item.fee.status)
        && isDecimal(item.fee.feeAmount)
        && typeof item.fee.feeCurrency === 'string' && /^[A-Z]{3}$/.test(item.fee.feeCurrency)
        && ['SEND', 'RECEIVE', 'AVAILABLE'].includes(item.fee.deductionSource ?? '')))
    || value[0].role === value[1].role) throw new Error('Invalid participant fee response.');
  return value as Participant[];
}

/** Display both fee records without treating unavailable data as a zero fee. */
export default function ParticipantFees({ transactionId }: { transactionId: string }) {
  const query = useExchangeRead('fees', ['admin-participant-fees', transactionId], signal => loadParticipantFees(transactionId, signal));
  return <Box sx={{ mt: 2 }}><Divider sx={{ mb: 1.5 }} /><Typography variant="subtitle1" fontWeight={700}>Participant fees</Typography>
    {query.isLoading && <Typography variant="body2">Loading fees…</Typography>}
    {query.isError && <Alert severity="error">{query.error.message} <Button onClick={() => void query.refetch()}>Retry</Button></Alert>}
    {query.isSuccess && <Stack spacing={1}>{query.data.map(({ role, fee }) => <Box key={role}>
      <Typography variant="body2" fontWeight={700}>{role === 'CREATOR' ? 'Offer creator' : 'Matcher'} · {fee.userId}</Typography>
      <Typography variant="body2">{fee.status === 'NOT_AVAILABLE' || fee.feeAmount === null ? 'Fee not available' : `${fee.feeAmount} ${fee.feeCurrency} · ${fee.deductionSource} · ${fee.status}`}</Typography>
    </Box>)}</Stack>}
  </Box>;
}
