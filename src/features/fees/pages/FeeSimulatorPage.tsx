import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CalculateOutlined, ReceiptLongOutlined } from '@mui/icons-material';
import {
  Alert, Box, Button, Card, Chip, Divider, MenuItem, Stack, TextField, Typography,
} from '@mui/material';
import type { AdminSession } from '../../session/sessionApi';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { displayAmount } from '../../../shared/utils/matchAmount';
import { feeCurrencies, feeGrossHint, validFeeGross } from '../feeAmounts';
import {
  FeeApiError, feeParticipantPermission, feePricingPermission, isExchangeFee, simulateFee, validScenario,
  type ConfigurableFeeType, type FeeScenario,
} from '../api/feesApi';

type Estimate = Awaited<ReturnType<typeof simulateFee>>;
type Catalogue = NonNullable<typeof feeCurrencies>;
const card = { p: { xs: 2, sm: 3 }, minWidth: 0, borderRadius: 2 };

/** Describe failures without displaying a service payload or implying a missing fee is zero. */
function failureMessage(error: Error, exchange: boolean) {
  if (error instanceof FeeApiError) {
    if (error.status === 401) return 'Your session has expired. Sign in again.';
    if (error.status === 403) return 'Access to this preview was refused. Check your current permissions.';
    if (error.status === 400) return 'Check the amounts and currencies. The fee must leave a positive balance.';
    if ((error.status === 409 && error.code === 'FEE_CONFIGURATION_UNAVAILABLE')
        || (error.status === 404 && error.code === 'FEE_CONFIG_NOT_FOUND')) {
      return 'No active fee is available for this selection. Choose another currency or contact Finance.';
    }
  }
  return exchange ? 'The estimate could not be verified. Request a new preview when ready.'
    : 'The result is unknown. Fee may have recorded a preview. No funds moved. A new preview gets a new ID.';
}

/** Display verified money and rule identifiers without recomputing the service price. */
function Breakdown({ price, input, catalogue }: { price: Estimate; input: FeeScenario; catalogue: Catalogue }) {
  const exchange = isExchangeFee(input.type);
  const currency = exchange ? input.receiveCurrency : input.currency;
  const netLabel = exchange ? 'Net received' : input.type === 'Deposit' ? 'Net wallet credit' : 'Net payout';
  const rows = [
    ['Total debit', price.debit, input.currency],
    ...(exchange ? [['Gross receipt', price.gross, currency]] : []),
    ['Included fee', price.fee, currency],
  ];
  return <Stack spacing={2} role="status" sx={{ fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
    <Box>
      <Typography variant="body2" color="text.secondary">{netLabel}</Typography>
      <Typography variant="h4" color="primary">{displayAmount(price.net, catalogue.minorUnits[currency])} {currency}</Typography>
    </Box>
    {rows.map(([label, amount, code]) => (
      <Stack key={label} direction="row" justifyContent="space-between" gap={2} flexWrap="wrap">
        <Typography variant="body2" color="text.secondary">{label}</Typography>
        <Typography variant="body2" fontWeight={600}>{displayAmount(amount, catalogue.minorUnits[code])} {code}</Typography>
      </Stack>
    ))}
    <Divider />
    <Box>
      <Typography variant="body2" fontWeight={600}>Configuration · Version {price.version}</Typography>
      <Typography variant="caption" fontFamily="monospace">{price.feeConfigId}</Typography>
    </Box>
    {price.calculationId && <Box>
      <Typography variant="body2" fontWeight={600}>Calculation ID</Typography>
      <Typography variant="caption" fontFamily="monospace">{price.calculationId}</Typography>
      <Typography display="block" variant="caption" color="text.secondary" mt={0.5}>
        <time dateTime={price.calculatedAt}>{new Date(price.calculatedAt).toLocaleString()}</time>
      </Typography>
    </Box>}
  </Stack>;
}

/** Render only the products granted by this session. Role names and settings access grant no previews. */
export default function FeeSimulatorPage({ session, recheck }: { session: AdminSession; recheck: () => void }) {
  const products: ConfigurableFeeType[] = [];
  if (session.permissions.includes(feePricingPermission)) products.push('Deposit', 'Transfer', 'Withdrawal');
  if (session.permissions.includes(feeParticipantPermission)) products.push('Offer creator', 'Matcher');
  if (!products.length) return null;
  if (!feeCurrencies) return <Alert severity="error">The fee currency catalogue is unavailable.</Alert>;
  return <Simulator catalogue={feeCurrencies} products={products} session={session} recheck={recheck} />;
}

/** Own one estimate in the current session. Edits detach both settled results and delayed responses. */
function Simulator({ catalogue, products, session, recheck }: {
  catalogue: Catalogue; products: ConfigurableFeeType[]; session: AdminSession; recheck: () => void;
}) {
  const { currencies, minorUnits } = catalogue;
  const [input, setInput] = useState<FeeScenario>({
    type: products[0], currency: currencies[0], amount: '', receiveCurrency: currencies[1] ?? '', receiveAmount: '',
  });
  const exchange = isExchangeFee(input.type);
  const pending = useRef<AbortController | null>(null);
  const result = useMutation({
    mutationFn: (signal: AbortSignal) => simulateFee(input, minorUnits, session, signal),
    retry: false, gcTime: 0, networkMode: 'always',
  });
  useEffect(() => () => pending.current?.abort(), []);

  /** Clear the displayed price before an input or operation can change its meaning. */
  function edit(fields: Partial<FeeScenario>) {
    pending.current?.abort();
    pending.current = null;
    result.reset();
    setInput(previous => ({ ...previous, ...fields }));
  }

  /** Submit once per deliberate action. Ignore refusals belonging to a retired form. */
  function preview(event: FormEvent) {
    event.preventDefault();
    if (pending.current || !products.includes(input.type) || !validScenario(input, minorUnits)) return;
    const attempt = new AbortController();
    pending.current = attempt;
    result.mutate(attempt.signal, {
      onError: error => {
        if (!attempt.signal.aborted && error instanceof FeeApiError && [401, 403].includes(error.status ?? 0)) recheck();
      },
      onSettled: () => { if (pending.current === attempt) pending.current = null; },
    });
  }

  /** Keep each gross amount paired with its own currency and precision. */
  function moneyField(label: string, receive = false) {
    const currency = receive ? input.receiveCurrency : input.currency;
    const value = receive ? input.receiveAmount : input.amount;
    const scale = minorUnits[currency];
    return <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 105px', gap: 1.5 }}>
      <TextField label={label} value={value} placeholder="0.00" autoComplete="off"
        slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 32 } }}
        onChange={event => edit(receive ? { receiveAmount: event.target.value } : { amount: event.target.value })}
        error={!!value && !validFeeGross(value, scale)} helperText={feeGrossHint(scale)} />
      <TextField select label={receive ? 'Receive in' : exchange ? 'Send in' : 'Currency'} value={currency}
        onChange={event => {
          const code = event.target.value;
          if (receive) edit({ receiveCurrency: code });
          else edit({ currency: code, receiveCurrency: code === input.receiveCurrency ? currency : input.receiveCurrency });
        }}>
        {currencies.map(code => <MenuItem key={code} value={code} disabled={receive && code === input.currency}>
          {code}
        </MenuItem>)}
      </TextField>
    </Box>;
  }

  return <Stack spacing={2.5} sx={{ maxWidth: 1120 }}>
    <Box>
      <Typography component="h1" variant="h4" mb={0.75}>Fee Simulator</Typography>
      <Typography color="text.secondary">Preview active fees without moving funds or locking a price.</Typography>
    </Box>
    <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', lg: 'repeat(2, minmax(0, 1fr))' } }}>
      <Card variant="outlined" component="form" onSubmit={preview} sx={card}>
        <Stack spacing={2.5}>
          <Typography component="h2" variant="h6">Transaction details</Typography>
          <TextField select label="Operation" value={input.type}
            onChange={event => edit({ type: event.target.value as ConfigurableFeeType, amount: '', receiveAmount: '' })}>
            {products.map(type => <MenuItem key={type} value={type}>{type === 'Transfer' ? 'Send' : type}</MenuItem>)}
          </TextField>
          {moneyField(exchange ? 'Send amount' : 'Gross amount')}
          {exchange && moneyField('Gross receive amount', true)}
          <Typography variant="body2" color="text.secondary">
            {exchange ? 'Enter both sides of one match. The fee comes out of the amount received.'
              : 'The fee is included in the gross amount. Each successful preview creates a calculation record.'}
          </Typography>
          <Button type="submit" variant="contained" size="large" startIcon={<CalculateOutlined />}
            disabled={result.isPending || !validScenario(input, minorUnits)}>Preview fee</Button>
        </Stack>
      </Card>
      <Card variant="outlined" component="section" aria-labelledby="breakdown" sx={{ ...card, display: 'flex', flexDirection: 'column' }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" mb={2}>
          <Typography component="h2" id="breakdown" variant="h6">Fee breakdown</Typography>
          {result.isSuccess && <Chip size="small" color="primary" variant="outlined" label="Estimate" />}
        </Stack>
        <Box aria-live="polite" sx={{ flex: 1, display: 'grid', alignContent: result.isIdle ? 'center' : 'start' }}>
          {result.isIdle && <Stack alignItems="center" textAlign="center" gap={1} py={3}>
            <ReceiptLongOutlined color="disabled" sx={{ fontSize: 40 }} />
            <Typography color="text.secondary" variant="body2" maxWidth={270}>
              Preview a fee to see the deduction, net amount and active rule.
            </Typography>
          </Stack>}
          {result.isPending && <LoadingStatus label="Checking active pricing…" />}
          {result.isError && <Alert severity="warning">{failureMessage(result.error, exchange)}</Alert>}
          {result.isSuccess && <Breakdown price={result.data} input={input} catalogue={catalogue} />}
        </Box>
      </Card>
    </Box>
  </Stack>;
}
