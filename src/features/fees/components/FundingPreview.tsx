import { useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Alert, Button, Divider, Stack, TextField, Typography } from '@mui/material';
import { currencyMetadataQuery } from '../../users-wallets/api/usersApi';
import { amountHint, matchAmountUnits } from '../../../shared/utils/matchAmount';
import { previewFunding, type FeeConfiguration } from '../api/feesApi';

/** Use only the selected active version. A preview can create calculation history but never posts funds. */
export default function FundingPreview({ config }: { config: FeeConfiguration }) {
  const [amount, setAmount] = useState('');
  const busy = useRef(false);
  const catalogue = useQuery(currencyMetadataQuery);
  const scale = catalogue.isSuccess ? catalogue.data.minorUnits[config.currency] : undefined;
  const valid = matchAmountUnits(amount.trim(), scale) !== null;
  const result = useMutation({ mutationFn: (text: string) => previewFunding(config, text), retry: false });

  /** Send once on explicit request and clear stale results when the amount changes. */
  function preview(event: FormEvent) {
    event.preventDefault();
    if (!valid || busy.current) return;
    busy.current = true;
    result.mutate(amount.trim(), { onSettled: () => { busy.current = false; } });
  }

  return <Stack component="form" onSubmit={preview} spacing={1.5} sx={{ mt: 2 }}>
    <Divider />
    <Typography component="h3" variant="subtitle1" fontWeight={700}>Preview included fee</Typography>
    <TextField label={'Gross amount (' + config.currency + ')'} size="small" value={amount}
      onChange={event => { setAmount(event.target.value); result.reset(); }}
      slotProps={{ htmlInput: { inputMode: 'decimal' } }} disabled={result.isPending}
      error={!!amount && !valid} helperText={amountHint(config.currency, scale)} />
    <Button variant="outlined" type="submit" disabled={!valid || result.isPending}>Preview fee</Button>
    {result.isError && <Alert severity="warning">{result.error.message}</Alert>}
    {result.isSuccess && <Stack role="status" spacing={0.5}>
      <Typography variant="body2">Included fee · {result.data.feeAmount} {config.currency}</Typography>
      <Typography fontWeight={700}>{config.type === 'Deposit' ? 'Net Wallet credit' : 'Net payout'} · {result.data.netAmount} {config.currency}</Typography>
      <Typography variant="caption" color="text.secondary">Estimate only. No funds have moved.</Typography>
    </Stack>}
  </Stack>;
}
