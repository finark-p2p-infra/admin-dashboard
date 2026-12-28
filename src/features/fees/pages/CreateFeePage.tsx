import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { currencyMetadataQuery } from '../../users-wallets/api/usersApi';
import { feeGrossHint, validFeeGross, validateFeeAmounts } from '../feeAmounts';
import type { MinorUnits } from '../../../shared/utils/matchAmount';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { AdminSession } from '../../session/sessionApi';
import { checkAccess, markerKey, readMarker, remember, restoreDraft, retire } from '../feeRecovery';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Divider, MenuItem, Stack, Step, StepLabel, Stepper,
  TextField, Typography,
} from '@mui/material';
import {
  activationRestriction, configurableFeeTypes, createFeeConfig, FeeApiError, feeCreatePermission, feePreviewPermission, isExchangeFee,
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
  return 'The saved details are unavailable. Review the configuration list carefully.';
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

/** The separate development rehearsal retains its existing Wallet-backed metadata and navigation. */
export default function CreateFeePage() {
  const navigate = useNavigate();
  const catalogue = useQuery(currencyMetadataQuery);
  if (catalogue.isPending) return <Typography role="status">Loading currencies…</Typography>;
  if (catalogue.isError) return <Alert severity="error"
    action={<Button onClick={() => void catalogue.refetch()}>Retry</Button>}>{catalogue.error.message}</Alert>;
  return <DraftForm metadata={catalogue.data} close={rule => navigate('/fees', {
    state: rule && { createdFeeId: rule.id, createdFeeType: rule.type },
  })} />;
}

export interface EditorProps {
  session: AdminSession;
  recheck: () => void;
  close: (rule?: FeeConfiguration) => void;
}

/** Review exact terms, preview without committing and recover an interrupted creation only on request. */
export function DraftForm({ session, recheck, close, metadata }: Partial<Pick<EditorProps, 'session' | 'recheck'>> & {
  close: EditorProps['close']; metadata: { currencies: string[]; minorUnits: MinorUnits };
}) {
  const queryClient = useQueryClient();
  const canSave = !session || session.permissions.includes(feeCreatePermission);
  const canPreview = !session || session.permissions.includes(feePreviewPermission);
  const pendingFeeKey = session ? markerKey(session, 'create') : 'p2p-admin.pending-fee-config.v1';
  const [step, setStep] = useState(0);
  const [values, setValues] = useState<FormValues>(initialValues);
  const [errors, setErrors] = useState<FormErrors>({});
  const [gross, setGross] = useState('');
  const scale = metadata.minorUnits[values.currency];
  const validGross = validFeeGross(gross.trim(), scale);
  const preview = useMutation({
    mutationFn: (request: { config: NewFeeConfiguration; gross: string; scale: number }) =>
      previewFeeConfig(request.config, request.gross, request.scale, session),
    retry: false, networkMode: 'always',
    onError: error => { if (recheck && mountedRef.current) checkAccess(error, recheck); },
  });
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const mountedRef = useRef(true);
  const [pending, setPending] = useState(() => canSave ? readMarker(pendingFeeKey) : null);
  const previous = session && pending ? restoreDraft(pending) : undefined;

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
    if (savingRef.current || pending || preview.isPending) return;
    const next = validate(values, metadata.minorUnits);
    setErrors(next);
    if (Object.keys(next).length) { setStep(0); return; }
    if (step === 0) setStep(1);
    else if (canPreview && validGross && scale !== undefined) preview.mutate({ config: reviewedDraft(values), gross: gross.trim(), scale });
  }

  /**
   * Store the original terms and key before the first send. A lost reply never starts a new submission.
   * @param replay explicitly recover the saved creation after re-authentication or a transport failure
   */
  async function saveDraft(replay = false) {
    if (savingRef.current || !canSave || preview.isPending || (replay ? !previous : pending)) return;
    if (!replay) {
      const next = validate(values, metadata.minorUnits);
      if (Object.keys(next).length) { setErrors(next); setStep(0); return; }
    }
    const input = previous?.terms ?? reviewedDraft(values);
    const key = session ? previous?.key ?? crypto.randomUUID() : undefined;
    const raw = pending ?? JSON.stringify(session ? { key, terms: input } : input);
    savingRef.current = true;
    setSaving(true);
    setSaveError('');
    try {
      if (replay) {
        if (readMarker(pendingFeeKey) !== raw) throw new Error('Recovery marker changed.');
      } else remember(pendingFeeKey, raw);
    } catch {
      setSaveError('Could not preserve the request. Check this tab’s storage before continuing.');
      savingRef.current = false;
      setSaving(false);
      return;
    }
    try {
      const result = await createFeeConfig(input, metadata.minorUnits[input.currency], session, key, replay);
      retire(pendingFeeKey, raw);
      void queryClient.invalidateQueries({ queryKey: [session ? 'fee-settings' : 'fee-configs'] });
      if (mountedRef.current) close(result);
    } catch (cause) {
      if (!mountedRef.current) return;
      if (recheck) checkAccess(cause, recheck);
      if (replay || uncertainFeeWrite(cause)) {
        setPending(raw);
        setSaveError(cause instanceof FeeApiError && cause.code === 'IDEMPOTENCY_KEY_REUSED'
          ? 'This submission conflicts with an earlier draft. Check the recorded terms before continuing.'
          : 'The previous fee creation result is unknown.');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        try { retire(pendingFeeKey, raw); } catch { setPending(raw); }
        setSaveError(cause instanceof FeeApiError ? cause.message : 'The fee configuration could not be saved.');
      }
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  }

  /** Allow a new request only after the operator has checked the configuration list. */
  function acknowledgePending() {
    try { if (pending) retire(pendingFeeKey, pending); setPending(null); setSaveError(''); }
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
      <Button disabled={saving} onClick={() => close()} startIcon={<ArrowBackRoundedIcon />} sx={{ mb: 2, ml: -1 }}>Back to Fee Settings</Button>
      <Typography component="h1" variant="h4" sx={{ mb: 0.75 }}>{canSave ? 'Create fee configuration' : 'Preview fee configuration'}</Typography>
      <Typography color="text.secondary" sx={{ mb: 2 }}>
        {canSave ? 'Review your draft before saving. A different administrator must approve it.'
          : 'Check the proposed terms without saving a draft.'}
      </Typography>
      {pending && <Alert severity="warning" sx={{ mb: 3 }}>
        {saveError || 'The previous fee creation result is unknown.'} Check the fee configurations for the intended rule before creating another.
        <Typography variant="body2" sx={{ mt: 0.5, overflowWrap: 'anywhere' }}>{previous ? describePending(JSON.stringify(previous.terms)) : session ? 'Saved details are unavailable.' : describePending(pending)}</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1 }}>
          {previous && <Button variant="contained" disabled={saving} onClick={() => void saveDraft(true)}>
            {saving ? 'Checking draft…' : 'Retry original submission'}
          </Button>}
          <Button disabled={saving} onClick={() => close()} size="small">Check fee configurations</Button>
          <Button disabled={saving} size="small" onClick={acknowledgePending}>I checked the configurations</Button>
        </Stack>
      </Alert>}
      {saveError && !pending && step === 0 && <Alert severity="error" sx={{ mb: 3 }}>{saveError}</Alert>}

      <Stepper activeStep={step} alternativeLabel sx={{ mb: 3, maxWidth: 800, mx: 'auto', '& .MuiStepLabel-label': { fontSize: { xs: 12, sm: 14 } } }}>
        {steps.map((label) => <Step key={label}><StepLabel>{!canPreview && label === steps[1] ? 'Review draft' : label}</StepLabel></Step>)}
      </Stepper>

      <Box component="form" noValidate onSubmit={handleContinue}>
        <Box component="fieldset" disabled={saving || Boolean(pending)} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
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
                  {metadata.currencies.map((currency) => <MenuItem key={currency} value={currency}>{currency}</MenuItem>)}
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
              {canPreview && <><Divider />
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
              <Typography variant="body2" color="text.secondary">A preview moves no funds and locks no price.</Typography></>}
              {saveError && !pending && <Alert severity="error">{saveError}</Alert>}
            </Stack>}
          </Card>

          <Card variant="outlined" sx={{ p: { xs: 2.5, md: 3 }, minWidth: 0 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1} sx={{ mb: 0.5 }}>
              <Typography component="h2" variant="h6">Rule summary</Typography><Chip size="small" label="Draft" />
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{canSave ? 'Review this configuration before saving.' : 'Review the proposed terms.'}</Typography>
            <Divider />
            {summary.map(([label, text]) => <Stack key={label} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 1.1, borderBottom: '1px solid', borderColor: 'divider' }}>
              <Typography variant="body2" color="text.secondary">{label}</Typography><Typography variant="body2" fontWeight={650} sx={{ textAlign: 'right', overflowWrap: 'anywhere' }}>{text}</Typography>
            </Stack>)}
          </Card>
        </Box>

        <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ mt: 3 }}>
          {step === 0 ? <Button onClick={() => close()}>Cancel</Button> : <Button disabled={preview.isPending} onClick={() => { preview.reset(); setStep(0); }}>Back</Button>}
          {step === 0 ? <Button type="submit" variant="contained">Continue</Button> : canSave ? <Button type="button" variant="contained" disabled={saving || Boolean(pending) || preview.isPending}
            sx={saving ? { '&.Mui-disabled': { bgcolor: 'primary.main', color: 'primary.contrastText' } } : undefined}
            startIcon={saving ? <CircularProgress size={16} color="inherit" aria-hidden="true" /> : undefined}
            onClick={() => void saveDraft()}>{saving ? <span role="status" aria-live="polite">Saving…</span> : 'Save draft'}</Button> : <Button onClick={() => close()}>Done</Button>}
        </Stack>
        </Box>
      </Box>
    </Box>
  );
}
