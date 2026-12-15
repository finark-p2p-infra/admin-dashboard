import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import AccountBalanceWalletOutlinedIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import ArrowOutwardRoundedIcon from '@mui/icons-material/ArrowOutwardRounded';
import SouthWestRoundedIcon from '@mui/icons-material/SouthWestRounded';
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Divider, FormControl, FormControlLabel, FormLabel,
  MenuItem, Radio, RadioGroup, Stack, Step, StepLabel, Stepper, TextField, Typography,
} from '@mui/material';
import { createFeeConfig, FeeApiError, uncertainFeeWrite } from '../api/feesApi';
import type { NewFeeConfiguration } from '../api/feesApi';
import DateTimeField from '../../../shared/components/DateTimeField';

type FeeType = 'Transaction' | 'Transfer' | 'Withdrawal' | 'FX spread';
type FeeMethod = 'Percentage' | 'Flat';
type Collection = 'Send amount' | 'Receive amount' | 'Available wallet balance';
type CurrencySide = 'Sending currency' | 'Receiving currency';

interface FormValues {
  type: FeeType;
  currency: string;
  method: FeeMethod;
  value: string;
  minFee: string;
  maxFee: string;
  collection: Collection;
  feeCurrency: CurrencySide;
  effectiveFrom: string;
  effectiveTo: string;
}

type FormErrors = Partial<Record<'value' | 'minFee' | 'maxFee' | 'effectiveFrom' | 'effectiveTo', string>>;

const steps = ['Fee details', 'Collection', 'Review'];
const pendingFeeKey = 'p2p-admin.pending-fee-config.v1';
const initialValues: FormValues = {
  type: 'Transaction', currency: 'CAD', method: 'Percentage', value: '', minFee: '', maxFee: '',
  collection: 'Send amount', feeCurrency: 'Sending currency', effectiveFrom: '', effectiveTo: '',
};
const collections: { value: Collection; description: string; icon: typeof ArrowOutwardRoundedIcon }[] = [
  { value: 'Send amount', description: 'Add the fee to the amount the participant sends.', icon: ArrowOutwardRoundedIcon },
  { value: 'Receive amount', description: 'Deduct the fee from the amount the participant receives.', icon: SouthWestRoundedIcon },
  { value: 'Available wallet balance', description: 'Collect the fee from the participant’s available wallet balance.', icon: AccountBalanceWalletOutlinedIcon },
];

/** Check decimals against the Fee service's NUMERIC(19,6) range. */
function isDecimal(value: string): boolean {
  const match = /^(\d+)(?:\.\d{1,6})?$/.exec(value.trim());
  return Boolean(match && (match[1].replace(/^0+/, '') || '0').length <= 13);
}

/** Compare validated decimal strings exactly, without rounding large values in JavaScript. */
function decimalGreaterThan(left: string, right: string): boolean {
  const toUnits = (value: string) => {
    const [whole, fraction = ''] = value.trim().split('.');
    return BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, '0'));
  };
  return toUnits(left) > toUnits(right);
}

/** Summarize the saved command so an operator can find it after a reload. */
function describePending(raw: string): string {
  try {
    const item = JSON.parse(raw) as Partial<NewFeeConfiguration>;
    if (typeof item.type === 'string' && typeof item.currency === 'string' && typeof item.method === 'string'
        && typeof item.value === 'string' && typeof item.effectiveFrom === 'string') {
      return [
        `Type: ${item.type}`, `Rule currency: ${item.currency}`, `Method: ${item.method}`, `Value: ${item.value}`,
        `Minimum: ${item.minFee ?? 'not set'}`, `Maximum: ${item.maxFee ?? 'not set'}`,
        `Collection: ${item.collection ?? 'not applicable'}`, `Fee currency: ${item.feeCurrency ?? 'not set'}`,
        `Status: ${item.status ?? 'Draft'}`, `Effective from: ${item.effectiveFrom}`,
        `Effective to: ${item.effectiveTo ?? 'not set'}`,
      ].join(' · ');
    }
  } catch { /* An unreadable marker still blocks another write. */ }
  return 'The saved request details are unavailable; check the configuration list carefully.';
}

/** Validate fee amounts, bounds, and the effective period before advancing or saving. */
function validate(values: FormValues): FormErrors {
  const errors: FormErrors = {};
  if (!isDecimal(values.value)) errors.value = 'Enter up to 13 whole digits and six decimal places.';
  else if (values.method === 'Percentage' && decimalGreaterThan(values.value, '100')) errors.value = 'Percentage must not exceed 100.';
  if (values.minFee && !isDecimal(values.minFee)) errors.minFee = 'Enter up to 13 whole digits and six decimal places.';
  if (values.maxFee && !isDecimal(values.maxFee)) errors.maxFee = 'Enter up to 13 whole digits and six decimal places.';
  if (values.minFee && values.maxFee && !errors.minFee && !errors.maxFee && decimalGreaterThan(values.minFee, values.maxFee)) {
    errors.maxFee = 'Maximum fee must be at least the minimum fee.';
  }
  const from = new Date(values.effectiveFrom).getTime();
  const to = new Date(values.effectiveTo).getTime();
  if (!values.effectiveFrom || Number.isNaN(from)) errors.effectiveFrom = 'Select an effective date and time.';
  else if (from <= Date.now()) errors.effectiveFrom = 'Choose a future date and time.';
  if (values.effectiveTo && (Number.isNaN(to) || (!Number.isNaN(from) && to <= from))) {
    errors.effectiveTo = 'End date must be after the start date.';
  }
  return errors;
}

/** Create a draft fee rule, protecting against duplicate writes after an unknown result. */
export default function CreateFeePage() {
  const navigate = useNavigate();
  const [step, setStep] = useState(0);
  const [values, setValues] = useState<FormValues>(initialValues);
  const [errors, setErrors] = useState<FormErrors>({});
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const [pending, setPending] = useState<string | null>(() => {
    try { const raw = sessionStorage.getItem(pendingFeeKey); return raw === null ? null : raw || 'unavailable'; }
    catch { return 'unavailable'; }
  });

  // A save may finish after the operator navigates elsewhere; do not redirect them back.
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  /** Update one form field and remove its previous validation message. */
  function updateField<K extends keyof FormValues>(field: K, value: FormValues[K]) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  /** Advance only when the fee details are valid and no write needs reconciliation. */
  function handleContinue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingRef.current || pending) return;
    if (step === 0) {
      const next = validate(values);
      setErrors(next);
      if (Object.keys(next).length) return;
    }
    setStep((current) => Math.min(current + 1, steps.length - 1));
  }

  /** Persist a draft once; an uncertain result blocks repeat writes until manually checked. */
  async function saveDraft() {
    if (savingRef.current || pending) return;
    const next = validate(values);
    if (Object.keys(next).length) { setErrors(next); setStep(0); return; }
    savingRef.current = true;
    setSaving(true);
    setSaveError('');
    const input: NewFeeConfiguration = {
      type: values.type, currency: values.currency, method: values.method, value: values.value.trim(),
      minFee: values.minFee.trim() || undefined, maxFee: values.maxFee.trim() || undefined,
      collection: values.type === 'Transaction' ? values.collection : undefined,
      feeCurrency: values.type === 'Transaction' ? values.feeCurrency : 'Sending currency', status: 'Draft',
      effectiveFrom: new Date(values.effectiveFrom).toISOString(),
      effectiveTo: values.effectiveTo ? new Date(values.effectiveTo).toISOString() : undefined,
    };
    try {
      // There is no idempotency key for this endpoint; record the exact command before sending.
      sessionStorage.setItem(pendingFeeKey, JSON.stringify(input));
    } catch {
      setSaveError('Browser session storage is unavailable. Enable it before saving a fee so interrupted requests can be checked.');
      savingRef.current = false;
      setSaving(false);
      return;
    }
    try {
      const result = await createFeeConfig(input);
      sessionStorage.removeItem(pendingFeeKey);
      if (mountedRef.current) navigate('/fees', { state: { createdFeeId: result.id, createdFeeType: result.type } });
    } catch (cause) {
      if (uncertainFeeWrite(cause)) {
        if (mountedRef.current) {
          setSaveError(cause instanceof FeeApiError ? cause.message : '');
          setPending(JSON.stringify(input));
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      } else {
        try { sessionStorage.removeItem(pendingFeeKey); }
        catch {
          if (mountedRef.current) {
            setPending(JSON.stringify(input));
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        }
        if (mountedRef.current) setSaveError(cause instanceof Error ? cause.message : 'The fee configuration could not be saved.');
      }
    } finally { savingRef.current = false; if (mountedRef.current) setSaving(false); }
  }

  /** Allow a new request only after the operator has checked the configuration list. */
  function acknowledgePending() {
    try { sessionStorage.removeItem(pendingFeeKey); setPending(null); setSaveError(''); }
    catch { setSaveError('Browser session storage is unavailable. Enable it before continuing.'); }
  }

  /** Keep the fee-currency side consistent with the selected transaction collection source. */
  function chooseCollection(collection: Collection) {
    setValues((current) => ({ ...current, collection,
      feeCurrency: collection === 'Receive amount' ? 'Receiving currency'
        : collection === 'Send amount' ? 'Sending currency' : current.collection === 'Available wallet balance' ? current.feeCurrency : 'Sending currency' }));
  }

  // A transaction rule is selected by the sending currency, which may differ
  // from the receiving currency used to collect a flat fee or its limits.
  const summary = [
    ['Fee type', values.type], [values.type === 'Transaction' ? 'Rule currency (participant sends)' : 'Rule currency', values.currency], ['Calculation method', values.method],
    ['Value', values.value ? `${values.value} ${values.method === 'Percentage' ? '%' : '(fee currency)'}` : 'Not set'],
    ['Minimum fee', values.minFee ? `${values.minFee} (fee currency)` : 'Not set'],
    ['Maximum fee', values.maxFee ? `${values.maxFee} (fee currency)` : 'Not set'],
    ...(values.type === 'Transaction' ? [['Collection', values.collection]] : []),
    ['Fee currency', values.type === 'Transaction' ? values.feeCurrency : 'Rule currency'],
    ['Effective from', values.effectiveFrom ? new Date(values.effectiveFrom).toLocaleString() : 'Not set'],
    ['Effective to', values.effectiveTo ? new Date(values.effectiveTo).toLocaleString() : 'No end date'],
  ];

  return (
    <Box>
      <Button component={RouterLink} to="/fees" startIcon={<ArrowBackRoundedIcon />} sx={{ mb: 2, ml: -1 }}>Back to fee configurations</Button>
      <Typography component="h1" variant="h4" sx={{ mb: 0.75 }}>Create fee configuration</Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>Set up a fee rule and review it before saving a draft.</Typography>
      {pending && <Alert severity="warning" sx={{ mb: 3 }}>
        {saveError || 'The previous fee creation result is unknown.'} Check the fee configurations for the intended rule before creating another.
        <Typography variant="body2" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>{describePending(pending)}</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1 }}>
          <Button component={RouterLink} to="/fees" size="small">Check fee configurations</Button>
          <Button size="small" onClick={acknowledgePending}>I checked the configurations</Button>
        </Stack>
      </Alert>}
      {saveError && !pending && step !== 2 && <Alert severity="error" sx={{ mb: 3 }}>{saveError}</Alert>}

      <Stepper activeStep={step} alternativeLabel sx={{ mb: 3, maxWidth: 800, mx: 'auto', '& .MuiStepLabel-label': { fontSize: { xs: 12, sm: 14 } } }}>
        {steps.map((label) => <Step key={label}><StepLabel>{label}</StepLabel></Step>)}
      </Stepper>

      <Box component="form" noValidate onSubmit={handleContinue}>
        <Box component="fieldset" disabled={saving || Boolean(pending)} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1.6fr) minmax(300px, 1fr)' }, gap: 2.5, alignItems: 'start' }}>
          <Card variant="outlined" sx={{ p: { xs: 2.5, md: 3 }, minWidth: 0 }}>
            {step === 0 && <>
              <Typography component="h2" variant="h6">Fee details</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2.5 }}>Choose the fee type, amount and effective period.</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 2.5 }}>
                <TextField select label="Fee type" value={values.type} onChange={(event) => updateField('type', event.target.value as FeeType)} fullWidth>
                  {(['Transaction', 'Transfer', 'Withdrawal', 'FX spread'] as const).map((type) => <MenuItem key={type} value={type}>{type}</MenuItem>)}
                </TextField>
                <TextField select label={values.type === 'Transaction' ? 'Participant’s sending currency' : 'Rule currency'} value={values.currency}
                  helperText={values.type === 'Transaction' ? 'Used to select this rule; the fee currency is chosen in the next step.' : undefined}
                  onChange={(event) => updateField('currency', event.target.value)} fullWidth>
                  {['CAD', 'NGN'].map((currency) => <MenuItem key={currency} value={currency}>{currency}</MenuItem>)}
                </TextField>
                <TextField select label="Calculation method" value={values.method} onChange={(event) => updateField('method', event.target.value as FeeMethod)} fullWidth>
                  {(['Percentage', 'Flat'] as const).map((method) => <MenuItem key={method} value={method}>{method}</MenuItem>)}
                </TextField>
                <TextField required label={values.method === 'Percentage' ? 'Value (%)' : 'Value (fee currency)'} value={values.value}
                  onChange={(event) => updateField('value', event.target.value)} error={Boolean(errors.value)}
                  helperText={errors.value || (values.method === 'Flat' ? 'The fee currency is selected in the next step.' : undefined)} fullWidth
                  slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
                <TextField label="Minimum fee (fee currency)" value={values.minFee} onChange={(event) => updateField('minFee', event.target.value)}
                  error={Boolean(errors.minFee)} helperText={errors.minFee || 'Optional'} fullWidth slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
                <TextField label="Maximum fee (fee currency)" value={values.maxFee} onChange={(event) => updateField('maxFee', event.target.value)}
                  error={Boolean(errors.maxFee)} helperText={errors.maxFee || 'Optional'} fullWidth slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
                <DateTimeField required label="Effective from" value={values.effectiveFrom} onChange={(value) => updateField('effectiveFrom', value)}
                  disabled={saving || Boolean(pending)} error={Boolean(errors.effectiveFrom)} helperText={errors.effectiveFrom || 'Your local time'} />
                <DateTimeField label="Effective to" value={values.effectiveTo} onChange={(value) => updateField('effectiveTo', value)}
                  disabled={saving || Boolean(pending)} error={Boolean(errors.effectiveTo)} helperText={errors.effectiveTo || 'Optional · your local time'} />
              </Box>
            </>}

            {step === 1 && <>
              <Stack direction="row" flexWrap="wrap" gap={1} sx={{ mb: 2.5 }}>
                <Chip label={`${values.type} fee`} size="small" /> <Chip label={`${values.type === 'Transaction' ? 'Participant sends' : 'Rule currency'}: ${values.currency}`} size="small" />
                <Chip label={`${values.value} ${values.method === 'Percentage' ? '%' : '(fee currency)'}`} size="small" />
              </Stack>
              {values.type === 'Transaction' ? <>
                <Typography component="h2" variant="h6">Collection method</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>Choose how each participant’s fee is collected.</Typography>
                <FormControl component="fieldset" fullWidth>
                  <FormLabel component="legend" sx={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>Collection method</FormLabel>
                  <RadioGroup value={values.collection} onChange={(event) => chooseCollection(event.target.value as Collection)} sx={{ gap: 1.25 }}>
                    {collections.map(({ value, description, icon: Icon }) => <Box key={value} sx={{ border: '1px solid', borderColor: values.collection === value ? 'primary.main' : 'divider', borderRadius: 2,
                      bgcolor: values.collection === value ? (theme) => theme.palette.mode === 'dark' ? '#302f50' : '#f2f1ff' : 'transparent' }}>
                      <FormControlLabel value={value} control={<Radio />} sx={{ m: 0, p: 1.5, width: '100%', alignItems: 'flex-start' }} label={
                        <Stack direction="row" spacing={1.5} alignItems="center"><Icon color="primary" /><Box><Typography fontWeight={700}>{value}</Typography><Typography variant="body2" color="text.secondary">{description}</Typography></Box></Stack>
                      } />
                    </Box>)}
                  </RadioGroup>
                </FormControl>
                {values.collection === 'Available wallet balance' && <Alert severity="info" sx={{ mt: 2 }}>The available balance must cover the fee before settlement.</Alert>}
                <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>Each participant pays their own separately calculated fee.</Typography>
              </> : <>
                <Typography component="h2" variant="h6">Fee currency</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>This rule uses its configured currency.</Typography>
              </>}
              {values.type === 'Transaction' && values.collection === 'Available wallet balance' && <FormControl component="fieldset" sx={{ mt: 2.5 }}>
                <FormLabel component="legend" sx={{ color: 'text.primary', fontWeight: 700 }}>Fee currency</FormLabel>
                {values.type === 'Transaction' && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                  The receiving currency depends on the participant’s exchange.
                </Typography>}
                <RadioGroup value={values.feeCurrency} onChange={(event) => updateField('feeCurrency', event.target.value as CurrencySide)}>
                  <FormControlLabel value="Sending currency" control={<Radio />} label="Sending currency (default)" />
                  <FormControlLabel value="Receiving currency" control={<Radio />} label="Receiving currency" />
                </RadioGroup>
              </FormControl>}
            </>}

            {step === 2 && <>
              <Typography component="h2" variant="h6">Review draft</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>Check the configuration before saving it.</Typography>
              {values.type === 'Transaction' && <Alert severity="info" sx={{ mb: 2 }}>Each participant is charged separately. {values.collection === 'Send amount' ? 'The fee is added to the participant’s send debit.' : values.collection === 'Receive amount' ? 'The fee is deducted from the participant’s received amount.' : 'The available balance must cover the fee before settlement.'}</Alert>}
              <Typography variant="body2" color="text.secondary">Saving creates a draft in the Fee service; it does not activate the rule.</Typography>
              {saveError && !pending && <Alert severity="error" sx={{ mt: 2 }}>{saveError}</Alert>}
            </>}
          </Card>

          <Card variant="outlined" sx={{ p: { xs: 2.5, md: 3 }, minWidth: 0 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
              <Typography component="h2" variant="h6">Rule summary</Typography><Chip size="small" label="Draft" />
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>Review this configuration before saving.</Typography>
            <Divider />
            {summary.map(([label, text]) => <Stack key={label} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 1.1, borderBottom: '1px solid', borderColor: 'divider' }}>
              <Typography variant="body2" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={650} sx={{ textAlign: 'right', overflowWrap: 'anywhere' }}>{text}</Typography>
            </Stack>)}
          </Card>
        </Box>

        <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ mt: 3 }}>
          {step === 0 ? <Button component={RouterLink} to="/fees">Cancel</Button> : <Button onClick={() => setStep((current) => current - 1)}>Back</Button>}
          {step < 2 ? <Button type="submit" variant="contained">Continue</Button> : <Button variant="contained" disabled={saving || Boolean(pending)}
            sx={saving ? { '&.Mui-disabled': { bgcolor: 'primary.main', color: 'primary.contrastText' } } : undefined}
            startIcon={saving ? <CircularProgress size={16} color="inherit" aria-hidden="true" /> : undefined}
            onClick={() => void saveDraft()}>{saving ? <span role="status" aria-live="polite">Saving…</span> : 'Save draft'}</Button>}
        </Stack>
        </Box>
      </Box>
    </Box>
  );
}
