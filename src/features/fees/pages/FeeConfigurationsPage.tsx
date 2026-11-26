import { useState } from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import ArrowForwardIosRoundedIcon from '@mui/icons-material/ArrowForwardIosRounded';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import {
  Alert, Box, Button, ButtonBase, Card, Chip, Divider, FormControl, InputLabel, MenuItem,
  Select, Stack, Tab, Tabs, Typography,
} from '@mui/material';
import { useFeesMock } from '../data/FeeMockContext';

const feeTypes = ['Transaction', 'Transfer', 'Withdrawal', 'FX spread'] as const;
type FeeType = (typeof feeTypes)[number];
type FeeConfiguration = ReturnType<typeof useFeesMock>['configs'][number];

/** Describe the denomination of a fixed fee without assuming the participant's receiving currency. */
function feeAmountCurrency(config: FeeConfiguration) {
  return config.type === 'Transaction' && config.feeCurrency === 'Receiving currency'
    ? 'receiving currency' : config.currency;
}

/** Format a stored sample fee value without suggesting a live quote. */
function displayValue(config: FeeConfiguration) {
  return config.method === 'Percentage' ? `${config.value}%` : `${config.value} ${feeAmountCurrency(config)}`;
}

/** Display date-only examples as dates and timestamps in the browser's local time. */
function displayEffectiveDate(value: string) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split('-').map(Number);
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(year, month - 1, day));
  }
  const timestamp = new Date(value);
  if (Number.isNaN(timestamp.getTime())) return value;
  return `${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(timestamp)} (local time)`;
}

/** Present a sample configuration status with a consistent compact badge. */
function FeeStatus({ status }: { status: FeeConfiguration['status'] }) {
  return <Chip size="small" label={status} color={status === 'Active' ? 'success' : 'default'}
    variant={status === 'Active' ? 'filled' : 'outlined'} sx={{ fontWeight: 650, width: 'fit-content' }} />;
}

/** Show a label and value in the selected configuration's detail panel. */
function DetailRow({ label, value }: { label: string; value: string | number }) {
  return <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ py: 1.2 }}>
    <Typography variant="body2" color="text.secondary">{label}</Typography>
    <Typography variant="body2" fontWeight={650} textAlign="right" sx={{ overflowWrap: 'anywhere' }}>{value}</Typography>
  </Stack>;
}

/** Browse and inspect in-memory fee configurations; no changes reach the Fee API. */
export default function FeeConfigurationsPage() {
  const { configs } = useFeesMock();
  const location = useLocation();
  const createdFeeId = (location.state as { createdFeeId?: string } | null)?.createdFeeId;
  const createdConfig = configs.find((config) => config.id === createdFeeId);
  const [type, setType] = useState<FeeType>(createdConfig?.type ?? 'Transaction');
  const [currency, setCurrency] = useState('All');
  const [status, setStatus] = useState('All');
  const [selectedId, setSelectedId] = useState(createdConfig?.id ?? '');
  const currencies = Array.from(new Set(configs.map((config) => config.currency))).sort();
  const visible = configs.filter((config) => config.type === type
    && (currency === 'All' || config.currency === currency)
    && (status === 'All' || config.status === status));
  const selected = visible.find((config) => config.id === selectedId) ?? visible[0];

  return <Box>
    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={2} sx={{ mb: 2.5 }}>
      <Box>
        <Typography variant="h4" component="h1" sx={{ mb: 0.75 }}>Fee configurations</Typography>
        <Typography color="text.secondary">Review the fee rules used across the platform.</Typography>
      </Box>
      <Button component={RouterLink} to="/fees/new" variant="contained" startIcon={<AddRoundedIcon />}
        sx={{ alignSelf: { xs: 'flex-start', sm: 'center' }, whiteSpace: 'nowrap' }}>Create fee</Button>
    </Stack>
    <Alert severity="info" sx={{ mb: 2.5 }}>
      Sample data only. New sample configurations are kept until this page is refreshed; no API is called.
    </Alert>
    {createdConfig && <Alert severity="success" sx={{ mb: 2.5 }}>Sample fee draft created.</Alert>}

    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) minmax(300px, 360px)' }, gap: 2.5, alignItems: 'start' }}>
      <Card variant="outlined" component="section" aria-label="Fee configurations" sx={{ p: { xs: 2, md: 2.5 }, minWidth: 0 }}>
        <Tabs value={type} onChange={(_, value: FeeType) => { setType(value); setSelectedId(''); }}
          variant="scrollable" scrollButtons="auto" aria-label="Fee type" sx={{ borderBottom: 1, borderColor: 'divider', mb: 2.5 }}>
          {feeTypes.map((feeType) => <Tab key={feeType} value={feeType} label={feeType} />)}
        </Tabs>

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mb: 2.5 }}>
          <FormControl size="small" fullWidth>
            <InputLabel id="fee-currency-filter">Currency</InputLabel>
            <Select labelId="fee-currency-filter" label="Currency" value={currency} onChange={(event) => setCurrency(event.target.value)}>
              <MenuItem value="All">All currencies</MenuItem>
              {currencies.map((code) => <MenuItem key={code} value={code}>{code}</MenuItem>)}
            </Select>
          </FormControl>
          <FormControl size="small" fullWidth>
            <InputLabel id="fee-status-filter">Status</InputLabel>
            <Select labelId="fee-status-filter" label="Status" value={status} onChange={(event) => setStatus(event.target.value)}>
              <MenuItem value="All">All statuses</MenuItem>
              <MenuItem value="Active">Active</MenuItem>
              <MenuItem value="Draft">Draft</MenuItem>
              <MenuItem value="Inactive">Inactive</MenuItem>
            </Select>
          </FormControl>
        </Stack>

        <Stack spacing={1.5}>
          {visible.map((config) => {
            const isSelected = selected?.id === config.id;
            return <ButtonBase key={config.id} onClick={() => setSelectedId(config.id)} aria-pressed={isSelected}
              aria-label={`View ${config.type} fee for ${config.currency}, ${config.status}`} sx={(theme) => ({
                width: '100%', textAlign: 'left', justifyContent: 'flex-start', alignItems: 'stretch', border: '1px solid',
                borderColor: isSelected ? 'primary.main' : 'divider', borderRadius: 2, p: { xs: 1.75, md: 2 },
                bgcolor: isSelected ? (theme.palette.mode === 'dark' ? 'rgba(165,163,255,0.10)' : '#f2f1ff') : 'background.paper',
                '&:focus-visible': { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: 2 },
              })}>
              <Stack direction="row" spacing={1.5} alignItems="flex-start" sx={{ width: '100%', minWidth: 0 }}>
                <Box sx={{ display: 'grid', placeItems: 'center', width: 42, height: 42, flexShrink: 0,
                  borderRadius: 1.5, bgcolor: 'primary.light', color: 'primary.dark' }} aria-hidden="true">
                  <SwapHorizRoundedIcon />
                </Box>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={1}>
                    <Box sx={{ minWidth: 0 }}>
                      <Typography fontWeight={700}>{config.type} fee</Typography>
                      <Typography variant="body2" color="text.secondary">{config.method} · {config.currency}
                        {config.type === 'Transaction' ? ` · ${config.collection}` : ''}</Typography>
                    </Box>
                    <FeeStatus status={config.status} />
                  </Stack>
                  <Stack direction="row" spacing={2} useFlexGap flexWrap="wrap" sx={{ mt: 1.5 }}>
                    <Box><Typography variant="caption" color="text.secondary">Fee</Typography><Typography variant="body2" fontWeight={700}>{displayValue(config)}</Typography></Box>
                    <Box><Typography variant="caption" color="text.secondary">Effective from</Typography><Typography variant="body2" fontWeight={600}>{displayEffectiveDate(config.effectiveFrom)}</Typography></Box>
                    <Box><Typography variant="caption" color="text.secondary">Version</Typography><Typography variant="body2" fontWeight={600}>v{config.version}</Typography></Box>
                  </Stack>
                </Box>
                <ArrowForwardIosRoundedIcon sx={{ fontSize: 14, color: 'text.secondary', alignSelf: 'center' }} />
              </Stack>
            </ButtonBase>;
          })}
          {visible.length === 0 && <Box sx={{ py: 5, textAlign: 'center' }}>
            <Typography fontWeight={650}>No fee configurations found</Typography>
            <Typography variant="body2" color="text.secondary">Try a different fee type or filter.</Typography>
          </Box>}
        </Stack>
      </Card>

      <Card variant="outlined" component="aside" aria-label="Selected fee configuration" sx={{ p: { xs: 2, md: 2.5 }, minWidth: 0 }}>
        <Typography variant="h6" component="h2" sx={{ mb: 1.5 }}>Selected configuration</Typography>
        {selected ? <>
          <Divider />
          <DetailRow label="Fee type" value={selected.type} />
          <DetailRow label="Fee value" value={displayValue(selected)} />
          <DetailRow label="Currency" value={selected.currency} />
          <DetailRow label="Method" value={selected.method} />
          {selected.type === 'Transaction' && <>
            <DetailRow label="Collection source" value={selected.collection} />
            <DetailRow label="Fee currency" value={selected.feeCurrency} />
          </>}
          <DetailRow label="Minimum fee" value={selected.minFee ? `${selected.minFee} ${feeAmountCurrency(selected)}` : 'Not set'} />
          <DetailRow label="Maximum fee" value={selected.maxFee ? `${selected.maxFee} ${feeAmountCurrency(selected)}` : 'Not set'} />
          <DetailRow label="Effective from" value={displayEffectiveDate(selected.effectiveFrom)} />
          <DetailRow label="Effective to" value={selected.effectiveTo ? displayEffectiveDate(selected.effectiveTo) : 'Not set'} />
          <DetailRow label="Version" value={selected.version} />
          <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ py: 1.2 }}>
            <Typography variant="body2" color="text.secondary">Status</Typography><FeeStatus status={selected.status} />
          </Stack>
          {selected.type === 'Transaction' && selected.currency === 'CAD' && selected.method === 'Percentage'
            && Number(selected.value) === 1 && !selected.minFee && !selected.maxFee
            && selected.collection === 'Send amount' && selected.feeCurrency === 'Sending currency' && (
            <Box sx={(theme) => ({ mt: 2, p: 2, borderRadius: 2,
              bgcolor: theme.palette.mode === 'dark' ? 'rgba(165,163,255,0.10)' : '#f2f1ff' })}>
              <Typography variant="caption" color="text.secondary" fontWeight={700}>EXAMPLE ONLY</Typography>
              <Typography variant="body2" sx={{ mt: 0.5 }}>
                If this participant sends 100 CAD, the fee is 1 CAD and their total send debit is 101 CAD.
              </Typography>
            </Box>
          )}
          {selected.type === 'Transaction' && <Alert severity="info" sx={{ mt: 2 }}>
            Each participant pays their own fee. The amount shown to each person depends on their fee configuration.
          </Alert>}
        </> : <Typography variant="body2" color="text.secondary">Select a configuration to see its details.</Typography>}
      </Card>
    </Box>
  </Box>;
}
