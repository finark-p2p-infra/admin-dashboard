import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { currencyMetadataQuery } from '../../users-wallets/api/usersApi';
import { feeGrossHint, validFeeGross, validateFeeAmounts } from '../feeAmounts';
import type { MinorUnits } from '../../../shared/utils/matchAmount';
import type { FormEvent } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Divider, MenuItem, Stack, Step, StepLabel, Stepper,
  TextField, Typography,
} from '@mui/material';
import {
  activationRestriction, configurableFeeTypes, createFeeConfig, FeeApiError, isExchangeFee,
  previewFeeConfig, uncertainFeeWrite, type ConfigurableFeeType, type FeeConfiguration,
  type FeeMethod, type NewFeeConfiguration,
} from '../api/feesApi';
import DateTimeField from '../../../shared/components/DateTimeField';

interface FormValues {
  type: ConfigurableFeeType;
  currency: string;
  method: FeeMethod;
  value: string;
  minFee: string;
  maxFee: string;
  effectiveFrom: string;
  effectiveTo: string;
}

type FormErrors = Partial<Record<'currency' | 'value' | 'minFee' | 'maxFee' | 'effectiveFrom' | 'effectiveTo', string>>;

const steps = ['Fee details', 'Review and preview'];
const pendingFeeKey = 'p2p-admin.pending-fee-config.v1';
const initialValues: FormValues = {
  type: 'Offer creator', currency: '', method: 'Percentage', value: '', minFee: '', maxFee: '',
  effectiveFrom: '', effectiveTo: '',
};

/** Build the same exact draft for pricing and creation after the local dates have been validated. */
function reviewedDraft(values: FormValues): NewFeeConfiguration {
  return { type: values.type, currency: values.currency, method: values.method, value: values.value.trim(),
    minFee: values.minFee.trim() || undefined, maxFee: values.maxFee.trim() || undefined, status: 'Draft',
    effectiveFrom: new Date(values.effectiveFrom).toISOString(),
    effectiveTo: values.effectiveTo ? new Date(values.effectiveTo).toISOString() : undefined };
}

/** Summarize the saved command so an operator can find it after a reload. */
function describePending(raw: string): string {
  try {
    const item = JSON.parse(raw) as Partial<FeeConfiguration>;
    if (typeof item.type === 'string' && typeof item.currency === 'string' && typeof item.method === 'string'
        && typeof item.value === 'string' && typeof item.effectiveFrom === 'string') {
      return [
        `Type: ${item.type}`, `Rule currency: ${item.currency}`, `Method: ${item.method}`, `Value: ${item.value}`,
        `Minimum: ${item.minFee ?? 'not set'}`, `Maximum: ${item.maxFee ?? 'not set'}`,
        ...(item.collection ? [`Collection: ${item.collection}`, `Fee currency: ${item.feeCurrency}`] : []),
        `Status: ${item.status ?? 'Draft'}`, `Effective from: ${item.effectiveFrom}`,
        `Effective to: ${item.effectiveTo ?? 'not set'}`,
      ].join(' · ');
    }
  } catch { /* An unreadable marker still blocks another write. */ }
  return 'The saved request details are unavailable; check the configuration list carefully.';
}

/** Validate exact fee terms and the effective period before advancing or saving. */
function validate(values: FormValues, units: MinorUnits): FormErrors {
  const errors: FormErrors = validateFeeAmounts(values, units);
  const from = new Date(values.effectiveFrom).getTime();
  const to = new Date(values.effectiveTo).getTime();
  if (!values.effectiveFrom || Number.isNaN(from)) errors.effectiveFrom = 'Select an effective date and time.';
  else if (from <= Date.now()) errors.effectiveFrom = 'Choose a future date and time.';
  if (values.effectiveTo && (Number.isNaN(to) || (!Number.isNaN(from) && to <= from))) {
    errors.effectiveTo = 'End date must be after the start date.';
  }
  return errors;
}

/** Preview and save a draft for one fee type and currency. Preserve interrupted submissions for review. */
export default function CreateFeePage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const catalogue = useQuery(currencyMetadataQuery);
  const metadata = catalogue.isError ? undefined : catalogue.data;
  const [step, setStep] = useState(0);
  const [values, setValues] = useState<FormValues>(initialValues);
  const [errors, setErrors] = useState<FormErrors>({});
  const [gross, setGross] = useState('');
  const scale = metadata?.minorUnits[values.currency];
  const validGross = validFeeGross(gross.trim(), scale);
  const preview = useMutation({
    mutationFn: (request: { config: NewFeeConfiguration; gross: string; scale: number }) =>
      previewFeeConfig(request.config, request.gross, request.scale),
    retry: false,
  });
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

  /** Clear dependent precision messages and old estimates when the terms change. */
  function updateField<K extends keyof FormValues>(field: K, value: FormValues[K]) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined,
      ...(['currency', 'value', 'method', 'minFee'].includes(field) && { value: undefined, minFee: undefined, maxFee: undefined }),
    }));
    setSaveError('');
    preview.reset();
  }

  /** Advance to review or request an estimate. Pressing Enter can never save a draft. */
  function handleContinue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (savingRef.current || pending || !metadata || preview.isPending) return;
    const next = validate(values, metadata.minorUnits);
    setErrors(next);
    if (Object.keys(next).length) { setStep(0); return; }
    if (step === 0) setStep(1);
    else if (validGross && scale !== undefined) preview.mutate({ config: reviewedDraft(values), gross: gross.trim(), scale });
  }

  /** Recheck current precision and persist once. Reconcile uncertain writes manually. */
  async function saveDraft() {
    if (savingRef.current || pending || !metadata || preview.isPending) return;
    const next = validate(values, metadata.minorUnits);
    if (Object.keys(next).length) { setErrors(next); setStep(0); return; }
    savingRef.current = true;
    setSaving(true);
    setSaveError('');
    const input = reviewedDraft(values);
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
      const result = await createFeeConfig(input, metadata.minorUnits[input.currency]);
      void queryClient.invalidateQueries({ queryKey: ['fee-configs'] });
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

  const exchange = isExchangeFee(values.type);
  const currencyLabel = exchange ? 'Receiving currency' : 'Rule currency';
  const currency = values.currency || 'currency';
  const restriction = activationRestriction({ type: values.type, value: values.value.trim() });
  const description = exchange ? 'Deduct this fee once from the ' + values.type.toLowerCase() + '’s gross receipt per settled match.'
    : values.type === 'Deposit' ? 'Deduct this fee from the gross deposit before the Wallet credit.'
    : 'The entered amount is the full Wallet debit. Deduct this fee once before payout.';
  const summary = [
    ['Fee type', values.type], [currencyLabel, values.currency || 'Not set'], ['Calculation method', values.method],
    ['Value', values.value ? values.value + (values.method === 'Percentage' ? '%' : ' ' + currency) : 'Not set'],
    ['Minimum fee', values.minFee ? values.minFee + ' ' + currency : 'Not set'],
    ['Maximum fee', values.maxFee ? values.maxFee + ' ' + currency : 'Not set'],
    ['Effective from', values.effectiveFrom ? new Date(values.effectiveFrom).toLocaleString() : 'Not set'],
    ['Effective to', values.effectiveTo ? new Date(values.effectiveTo).toLocaleString() : 'No end date'],
  ];

  return (
    <Box>
      <Button component={RouterLink} to="/fees" startIcon={<ArrowBackRoundedIcon />} sx={{ mb: 2, ml: -1 }}>Back to Fee Settings</Button>
      <Typography component="h1" variant="h4" sx={{ mb: 0.75 }}>Create fee configuration</Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>Set up a fee rule and review it before saving a draft.</Typography>
      {catalogue.isPending && <Typography role="status">Loading currencies…</Typography>}
      {catalogue.isError && <Alert severity="error" sx={{ mb: 2 }}
        action={<Button onClick={() => void catalogue.refetch()}>Retry</Button>}>{catalogue.error.message}</Alert>}
      {pending && <Alert severity="warning" sx={{ mb: 3 }}>
        {saveError || 'The previous fee creation result is unknown.'} Check the fee configurations for the intended rule before creating another.
        <Typography variant="body2" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>{describePending(pending)}</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1 }}>
          <Button component={RouterLink} to="/fees" size="small">Check fee configurations</Button>
          <Button size="small" onClick={acknowledgePending}>I checked the configurations</Button>
        </Stack>
      </Alert>}
      {saveError && !pending && step === 0 && <Alert severity="error" sx={{ mb: 3 }}>{saveError}</Alert>}

      <Stepper activeStep={step} alternativeLabel sx={{ mb: 3, maxWidth: 800, mx: 'auto', '& .MuiStepLabel-label': { fontSize: { xs: 12, sm: 14 } } }}>
        {steps.map((label) => <Step key={label}><StepLabel>{label}</StepLabel></Step>)}
      </Stepper>

      <Box component="form" noValidate onSubmit={handleContinue}>
        <Box component="fieldset" disabled={saving || Boolean(pending) || !metadata} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1.6fr) minmax(300px, 1fr)' }, gap: 2.5, alignItems: 'start' }}>
          <Card variant="outlined" sx={{ p: { xs: 2.5, md: 3 }, minWidth: 0 }}>
            {step === 0 && <>
              <Typography component="h2" variant="h6">Fee details</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2.5 }}>Choose the fee type, amount and effective period.</Typography>
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 2.5 }}>
                <TextField select label="Fee type" value={values.type} onChange={(event) => updateField('type', event.target.value as ConfigurableFeeType)} fullWidth>
                  {configurableFeeTypes.map((type) => <MenuItem key={type} value={type}>{type}</MenuItem>)}
                </TextField>
                <TextField select label={currencyLabel} value={values.currency}
                  error={Boolean(errors.currency)}
                  helperText={errors.currency || (exchange ? 'Applies only to this role and receipt currency.' : undefined)}
                  onChange={(event) => updateField('currency', event.target.value)} fullWidth>
                  {metadata?.currencies.map((currency) => <MenuItem key={currency} value={currency}>{currency}</MenuItem>)}
                </TextField>
                <TextField select label="Calculation method" value={values.method} onChange={(event) => updateField('method', event.target.value as FeeMethod)} fullWidth>
                  {(['Percentage', 'Flat'] as const).map((method) => <MenuItem key={method} value={method}>{method}</MenuItem>)}
                </TextField>
                <TextField required label={values.method === 'Percentage' ? 'Value (%)' : 'Flat fee (' + currency + ')'} value={values.value}
                  onChange={(event) => updateField('value', event.target.value)} error={Boolean(errors.value)}
                  helperText={errors.value || 'Enter 0 for free pricing.'} fullWidth
                  slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
                <TextField label={'Minimum fee (' + currency + ')'} value={values.minFee} onChange={(event) => updateField('minFee', event.target.value)}
                  error={Boolean(errors.minFee)} helperText={errors.minFee || 'Optional'} fullWidth slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
                <TextField label={'Maximum fee (' + currency + ')'} value={values.maxFee} onChange={(event) => updateField('maxFee', event.target.value)}
                  error={Boolean(errors.maxFee)} helperText={errors.maxFee || 'Optional'} fullWidth slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
                <DateTimeField required label="Effective from" value={values.effectiveFrom} onChange={(value) => updateField('effectiveFrom', value)}
                  disabled={saving || Boolean(pending)} error={Boolean(errors.effectiveFrom)} helperText={errors.effectiveFrom || 'Your local time'} />
                <DateTimeField label="Effective to" value={values.effectiveTo} onChange={(value) => updateField('effectiveTo', value)}
                  disabled={saving || Boolean(pending)} error={Boolean(errors.effectiveTo)} helperText={errors.effectiveTo || 'Optional · your local time'} />
              </Box>
            </>}

            {step === 1 && <Stack spacing={2}>
              <Typography component="h2" variant="h6">Review draft</Typography>
              <Typography variant="body2">{description} The net amount must stay positive.</Typography>
              {restriction && <Alert severity="info">{restriction}</Alert>}
              <Divider />
              <Typography component="h3" variant="subtitle1" fontWeight={700}>Preview this fee</Typography>
              <TextField label={(exchange ? 'Gross receipt' : values.type === 'Deposit' ? 'Gross deposit' : 'Full debit') + ' (' + currency + ')'}
                value={gross} onChange={event => { setGross(event.target.value); preview.reset(); }}
                error={!!gross && !validGross} disabled={preview.isPending} slotProps={{ htmlInput: { inputMode: 'decimal' } }}
                helperText={feeGrossHint(scale)} />
              <Button variant="outlined" type="submit" disabled={!validGross || preview.isPending}>
                {preview.isPending ? <span role="status">Calculating…</span> : 'Preview fee'}
              </Button>
              {preview.isError && <Alert severity="warning">{preview.error.message}</Alert>}
              {preview.isSuccess && <Box role="status" sx={{ p: 2, bgcolor: 'action.hover', borderRadius: 2 }}>
                <Typography variant="body2">Gross amount · {preview.data.grossAmount} {currency}</Typography>
                <Typography variant="body2">Included fee · {preview.data.feeAmount} {currency}</Typography>
                <Typography fontWeight={700}>{exchange ? 'Net receipt' : values.type === 'Deposit' ? 'Net Wallet credit' : 'Net payout'} · {preview.data.netAmount} {currency}</Typography>
                {!preview.data.activationSupported && !restriction && <Typography variant="body2">Activation is unavailable for this draft.</Typography>}
              </Box>}
              <Typography variant="body2" color="text.secondary">A preview moves no funds and locks no price. Saving creates a draft for separate activation.</Typography>
              {saveError && !pending && <Alert severity="error">{saveError}</Alert>}
            </Stack>}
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
          {step === 0 ? <Button component={RouterLink} to="/fees">Cancel</Button> : <Button disabled={preview.isPending} onClick={() => { preview.reset(); setStep(0); }}>Back</Button>}
          {step === 0 ? <Button type="submit" variant="contained">Continue</Button> : <Button type="button" variant="contained" disabled={saving || Boolean(pending) || preview.isPending}
            sx={saving ? { '&.Mui-disabled': { bgcolor: 'primary.main', color: 'primary.contrastText' } } : undefined}
            startIcon={saving ? <CircularProgress size={16} color="inherit" aria-hidden="true" /> : undefined}
            onClick={() => void saveDraft()}>{saving ? <span role="status" aria-live="polite">Saving…</span> : 'Save draft'}</Button>}
        </Stack>
        </Box>
      </Box>
    </Box>
  );
}
