import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import {
  Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider,
  InputAdornment, MenuItem, Stack, TextField, Typography,
} from '@mui/material';

interface OfferForm {
  user: string;
  fromCurrency: string;
  toCurrency: string;
  amount: string;
  receiveAmount: string;
  minimum: string;
  maximum: string;
  expiresAt: string;
}

type FieldErrors = Partial<Record<keyof OfferForm, string>>;

const currencies = ['CAD', 'NGN', 'USD', 'GBP', 'EUR'];
const sampleUsers = [
  { id: 'sample-1', name: 'Amara Okafor', email: 'amara@example.com' },
  { id: 'sample-2', name: 'Daniel Mensah', email: 'daniel@example.com' },
  { id: 'sample-3', name: 'Sarah Johnson', email: 'sarah@example.com' },
];
const emptyValues: OfferForm = {
  user: '', fromCurrency: 'CAD', toCurrency: 'NGN', amount: '', receiveAmount: '', minimum: '', maximum: '', expiresAt: '',
};

/** Return validation messages for the offer fields and source-currency match bounds. */
function validate(values: OfferForm): FieldErrors {
  const errors: FieldErrors = {};
  const decimal = /^\d+(?:\.\d{1,4})?$/;
  const positive = (value: string) => decimal.test(value) && Number(value) > 0 && Number.isFinite(Number(value));
  if (!values.user) errors.user = 'Select a sample user.';
  if (values.fromCurrency === values.toCurrency) errors.toCurrency = 'Choose a different receiving currency.';
  if (!positive(values.amount)) errors.amount = 'Enter a positive amount with up to four decimal places.';
  if (!positive(values.receiveAmount)) errors.receiveAmount = 'Enter a positive amount with up to four decimal places.';
  for (const field of ['minimum', 'maximum'] as const) {
    if (values[field] && (!positive(values[field]) || Number(values[field]) < 0.01)) errors[field] = 'Enter at least 0.01 with up to four decimal places.';
    else if (values[field] && positive(values.amount) && Number(values[field]) > Number(values.amount)) errors[field] = 'Cannot exceed the amount sent.';
  }
  if (values.minimum && values.maximum && !errors.minimum && !errors.maximum && Number(values.minimum) > Number(values.maximum)) {
    errors.maximum = 'Must be at least the minimum match amount.';
  }
  const expiry = new Date(values.expiresAt).getTime();
  if (!values.expiresAt || !Number.isFinite(expiry) || expiry <= Date.now()) errors.expiresAt = 'Choose a future date and time.';
  return errors;
}

/** Present an interactive offer preview using only sample users and local form state. */
export default function CreateOfferPage() {
  const [values, setValues] = useState<OfferForm>(emptyValues);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [reviewOpen, setReviewOpen] = useState(false);
  const selectedUser = sampleUsers.find((user) => user.id === values.user);
  const amount = Number(values.amount);
  const receive = Number(values.receiveAmount);
  const rate = amount > 0 && receive > 0 && Number.isFinite(receive / amount) ? (receive / amount).toLocaleString(undefined, { maximumFractionDigits: 6 }) : '—';

  /** Update a form field and clear its previously displayed validation message. */
  function updateField(field: keyof OfferForm, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined, ...(field === 'fromCurrency' && { toCurrency: undefined }) }));
  }

  /** Validate the local form and show its review dialog without sending or saving data. */
  function reviewOffer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors = validate(values);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length === 0) setReviewOpen(true);
  }

  const summary = [
    ['Sample user', selectedUser?.name ?? 'Not selected'],
    ['Sending', values.amount ? `${values.amount} ${values.fromCurrency}` : 'Not set'],
    ['Receiving', values.receiveAmount ? `${values.receiveAmount} ${values.toCurrency}` : 'Not set'],
    ['Indicative rate', rate === '—' ? rate : `1 ${values.fromCurrency} = ${rate} ${values.toCurrency}`],
    ['Minimum match', values.minimum ? `${values.minimum} ${values.fromCurrency}` : 'Not set'],
    ['Maximum match', values.maximum ? `${values.maximum} ${values.fromCurrency}` : 'Not set'],
    ['Expires', values.expiresAt && Number.isFinite(new Date(values.expiresAt).getTime()) ? new Date(values.expiresAt).toLocaleString() : 'Not set'],
  ];

  return <Box>
    <Button component={RouterLink} to="/offers" startIcon={<ArrowBackRoundedIcon />} sx={{ mb: 2, ml: -1 }}>Back to offers</Button>
    <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} justifyContent="space-between" gap={1} sx={{ mb: 0.75 }}>
      <Typography component="h1" variant="h4">Create offer</Typography><Chip label="UI preview" size="small" color="primary" variant="outlined" />
    </Stack>
    <Typography color="text.secondary" sx={{ mb: 3 }}>Explore how an offer could be prepared and reviewed.</Typography>
    <Alert severity="info" sx={{ mb: 3 }}>This is a mock screen with sample users. Nothing is sent, saved, matched, or reserved.</Alert>

    <Box component="form" onSubmit={reviewOffer} noValidate>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1.65fr) minmax(300px, 1fr)' }, gap: 3, alignItems: 'start' }}>
        <Stack spacing={2.5}>
          <Card variant="outlined" sx={{ p: { xs: 2.5, md: 3 } }}>
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2.5 }}>
              <PersonOutlineRoundedIcon color="primary" /><Box><Typography component="h2" variant="h6">Offer owner</Typography><Typography variant="body2" color="text.secondary">Choose a sample user for this preview.</Typography></Box>
            </Stack>
            <TextField select fullWidth required label="Sample user" value={values.user} onChange={(event) => updateField('user', event.target.value)} error={Boolean(errors.user)} helperText={errors.user || 'The real user list will be connected later.'}>
              {sampleUsers.map((user) => <MenuItem key={user.id} value={user.id}>{user.name} · {user.email}</MenuItem>)}
            </TextField>
          </Card>

          <Card variant="outlined" sx={{ p: { xs: 2.5, md: 3 } }}>
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2.5 }}>
              <SwapHorizRoundedIcon color="primary" /><Box><Typography component="h2" variant="h6">Exchange details</Typography><Typography variant="body2" color="text.secondary">Enter the amounts before any fees.</Typography></Box>
            </Stack>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'minmax(0, 1fr) 145px' }, gap: 2, mb: 2.5 }}>
              <TextField required fullWidth label="Amount to send" value={values.amount} onChange={(event) => updateField('amount', event.target.value)} error={Boolean(errors.amount)} helperText={errors.amount || 'Amount offered in the sending currency.'} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
              <TextField select fullWidth label="Sending currency" value={values.fromCurrency} onChange={(event) => updateField('fromCurrency', event.target.value)}>{currencies.map((currency) => <MenuItem key={currency} value={currency}>{currency}</MenuItem>)}</TextField>
              <TextField required fullWidth label="Expected amount to receive" value={values.receiveAmount} onChange={(event) => updateField('receiveAmount', event.target.value)} error={Boolean(errors.receiveAmount)} helperText={errors.receiveAmount || 'The requested amount before fees.'} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
              <TextField select fullWidth label="Receiving currency" value={values.toCurrency} onChange={(event) => updateField('toCurrency', event.target.value)} error={Boolean(errors.toCurrency)} helperText={errors.toCurrency}>{currencies.map((currency) => <MenuItem key={currency} value={currency}>{currency}</MenuItem>)}</TextField>
            </Box>
            <Box sx={(theme) => ({ p: 2, borderRadius: 2, bgcolor: theme.palette.mode === 'dark' ? '#252f42' : '#f7f7fd' })}>
              <Typography variant="body2" color="text.secondary">Indicative rate · based on entered amounts</Typography>
              <Typography fontWeight={700} sx={{ mt: 0.5 }}>{rate === '—' ? 'Enter amounts to calculate' : `1 ${values.fromCurrency} = ${rate} ${values.toCurrency}`}</Typography>
            </Box>
          </Card>

          <Card variant="outlined" sx={{ p: { xs: 2.5, md: 3 } }}>
            <Stack direction="row" spacing={1.5} alignItems="center" sx={{ mb: 2.5 }}>
              <TuneRoundedIcon color="primary" /><Box><Typography component="h2" variant="h6">Matching preferences</Typography><Typography variant="body2" color="text.secondary">Optional limits for individual matches.</Typography></Box>
            </Stack>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 2.5 }}>
              <TextField fullWidth label="Minimum match amount" value={values.minimum} onChange={(event) => updateField('minimum', event.target.value)} error={Boolean(errors.minimum)} helperText={errors.minimum || `Optional · in ${values.fromCurrency}`} slotProps={{ htmlInput: { inputMode: 'decimal' }, input: { endAdornment: <InputAdornment position="end">{values.fromCurrency}</InputAdornment> } }} />
              <TextField fullWidth label="Maximum match amount" value={values.maximum} onChange={(event) => updateField('maximum', event.target.value)} error={Boolean(errors.maximum)} helperText={errors.maximum || `Optional · in ${values.fromCurrency}`} slotProps={{ htmlInput: { inputMode: 'decimal' }, input: { endAdornment: <InputAdornment position="end">{values.fromCurrency}</InputAdornment> } }} />
              <TextField required fullWidth type="datetime-local" label="Offer expires" value={values.expiresAt} onChange={(event) => updateField('expiresAt', event.target.value)} error={Boolean(errors.expiresAt)} helperText={errors.expiresAt || 'Select a future date and time.'} slotProps={{ inputLabel: { shrink: true } }} />
            </Box>
          </Card>
        </Stack>

        <Card variant="outlined" sx={{ p: { xs: 2.5, md: 3 }, minWidth: 0 }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}><Typography component="h2" variant="h6">Offer summary</Typography><Chip size="small" label="Preview" /></Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>Illustrative details update as you enter them.</Typography>
          <Divider />
          {summary.map(([label, value]) => <Stack key={label} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 1.2, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography variant="body2" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={650} sx={{ textAlign: 'right', overflowWrap: 'anywhere' }}>{value}</Typography>
          </Stack>)}
          <Alert severity="info" sx={{ mt: 2 }}>Fees are configured separately. Fee calculation will be connected later.</Alert>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>When connected, the service will check the offer and reserve the sending funds. Matching depends on service configuration.</Typography>
        </Card>
      </Box>
      <Stack direction={{ xs: 'column-reverse', sm: 'row' }} justifyContent="flex-end" spacing={1.5} sx={{ mt: 3 }}>
        <Button component={RouterLink} to="/offers">Cancel</Button><Button type="submit" variant="contained">Review preview</Button>
      </Stack>
    </Box>

    <Dialog open={reviewOpen} onClose={() => setReviewOpen(false)} fullWidth maxWidth="sm" aria-labelledby="review-offer-title">
      <DialogTitle id="review-offer-title">Review offer preview</DialogTitle>
      <DialogContent>
        <Alert severity="info" sx={{ mb: 2 }}>Preview only. No offer will be created or stored.</Alert>
        {summary.map(([label, value]) => <Stack key={label} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
          <Typography variant="body2" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={650} sx={{ textAlign: 'right', overflowWrap: 'anywhere' }}>{value}</Typography>
        </Stack>)}
        <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>Fees are not calculated in this preview.</Typography>
      </DialogContent>
      <DialogActions><Button onClick={() => setReviewOpen(false)}>Back to editing</Button><Button component={RouterLink} to="/offers" variant="contained">Return to offers</Button></DialogActions>
    </Dialog>
  </Box>;
}
