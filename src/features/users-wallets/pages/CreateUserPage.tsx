import { rehearsal } from '../../../shared/fullAmount';
import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import AccountBalanceWalletOutlinedIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import PersonOutlineRoundedIcon from '@mui/icons-material/PersonOutlineRounded';
import {
  Alert, Box, Button, Card, Checkbox, CircularProgress, Divider, FormControl, FormControlLabel, FormGroup,
  FormHelperText, FormLabel, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import LoadingStatus from '../../../shared/components/LoadingStatus';

export type WalletCurrency = string;

export interface CreateUserFormValues {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
  countryOfResidence: string;
  nationality: string;
  createWallet: boolean;
  currencies: WalletCurrency[];
}

interface CreateUserPageProps {
  onSubmit: (values: CreateUserFormValues) => void | Promise<void>;
  isSubmitting?: boolean;
  isBlocked?: boolean;
  error?: ReactNode;
  success?: ReactNode;
  notice?: ReactNode;
  allowWallet?: boolean;
  availableCurrencies?: string[];
  currencyError?: string;
  currenciesLoading?: boolean;
}

const initialValues: CreateUserFormValues = {
  firstName: '', lastName: '', email: '', phoneNumber: '',
  countryOfResidence: '', nationality: '', createWallet: false, currencies: [],
};

type FieldErrors = Partial<Record<'firstName' | 'lastName' | 'email' | 'phoneNumber' | 'currencies', string>>;

/** Return field errors for an incomplete profile or wallet selection. */
function validate(values: CreateUserFormValues): FieldErrors {
  const errors: FieldErrors = {};
  if (!values.firstName.trim()) errors.firstName = 'Enter a first name.';
  if (!values.lastName.trim()) errors.lastName = 'Enter a last name.';
  if (!values.email.trim()) errors.email = 'Enter an email address.';
  else if (!/^[^\s@]+@[^\s@]+$/.test(values.email.trim())) errors.email = 'Enter a valid email address.';
  if (values.phoneNumber.trim() && !/^\+[1-9]\d{7,14}$/.test(values.phoneNumber.trim())) {
    errors.phoneNumber = 'Use an international number, for example +14165550123.';
  }
  if (values.createWallet && values.currencies.length === 0) errors.currencies = 'Select at least one currency.';
  return errors;
}

/** Render the profile form and optionally collect currencies to provision. */
export default function CreateUserPage({ onSubmit, isSubmitting = false, isBlocked = false, error, success, notice, allowWallet = rehearsal, availableCurrencies = [], currencyError, currenciesLoading = false }: CreateUserPageProps) {
  const isDisabled = isSubmitting || isBlocked;
  const [values, setValues] = useState<CreateUserFormValues>(initialValues);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [unexpectedError, setUnexpectedError] = useState(false);

  /** Update a profile field and clear its previous validation error. */
  function updateField(field: keyof Pick<CreateUserFormValues, 'firstName' | 'lastName' | 'email' | 'phoneNumber' | 'countryOfResidence' | 'nationality'>, value: string) {
    setValues((current) => ({ ...current, [field]: value }));
    setErrors((current) => ({ ...current, [field]: undefined }));
  }

  /** Add or remove a currency from the wallet selection. */
  function updateCurrency(currency: WalletCurrency, checked: boolean) {
    setValues((current) => ({ ...current, currencies: checked
      ? [...current.currencies, currency]
      : current.currencies.filter((item) => item !== currency) }));
    setErrors((current) => ({ ...current, currencies: undefined }));
  }

  /** Validate and normalize form values before handing them to the creation flow. */
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const nextErrors = validate(values);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    setUnexpectedError(false);
    try {
      await onSubmit({
        ...values,
        firstName: values.firstName.trim(), lastName: values.lastName.trim(), email: values.email.trim(),
        phoneNumber: values.phoneNumber.trim(), countryOfResidence: values.countryOfResidence.trim(),
        nationality: values.nationality.trim(), currencies: values.createWallet ? values.currencies : [],
      });
    } catch {
      setUnexpectedError(true);
    }
  }

  return (
    <Box sx={{ maxWidth: 1050 }}>
      <Button component={RouterLink} to="/users-wallets" startIcon={<ArrowBackRoundedIcon />} sx={{ mb: 2, ml: -1 }}>
        Back to users
      </Button>
      <Typography component="h1" variant="h4" sx={{ mb: 0.75 }}>Create user</Typography>
      <Typography color="text.secondary" sx={{ mb: 3 }}>{rehearsal ? 'Add a user profile and optionally create wallets for them.' : 'Create a customer profile. This does not create login credentials.'}</Typography>

      {notice && <Alert severity="info" sx={{ mb: 2.5 }}>{notice}</Alert>}
      {error && <Alert severity="error" sx={{ mb: 2.5 }}>{error}</Alert>}
      {success && <Alert severity="success" sx={{ mb: 2.5 }}>{success}</Alert>}
      {unexpectedError && <Alert severity="error" sx={{ mb: 2.5 }}>
        The request could not be completed. Check whether the user was created before trying again.
      </Alert>}

      <Box component="form" onSubmit={handleSubmit} noValidate>
        <Card variant="outlined" sx={{ mb: 2.5 }}>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ p: { xs: 2.5, md: 3 } }}>
            <Box sx={(theme) => ({ width: 40, height: 40, display: 'grid', placeItems: 'center', borderRadius: 2,
              bgcolor: theme.palette.mode === 'dark' ? '#39365f' : '#eeedff', color: 'primary.main' })}>
              <PersonOutlineRoundedIcon />
            </Box>
            <Box>
              <Typography component="h2" variant="h6">User information</Typography>
              <Typography variant="body2" color="text.secondary">Fields marked with an asterisk are required.</Typography>
            </Box>
          </Stack>
          <Divider />
          <Box sx={{ p: { xs: 2.5, md: 3 }, display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' }, gap: 2.5 }}>
            <TextField required fullWidth label="First name" value={values.firstName} onChange={(e) => updateField('firstName', e.target.value)}
              error={Boolean(errors.firstName)} helperText={errors.firstName} disabled={isDisabled} slotProps={{ htmlInput: { maxLength: 120, autoComplete: 'given-name' } }} />
            <TextField required fullWidth label="Last name" value={values.lastName} onChange={(e) => updateField('lastName', e.target.value)}
              error={Boolean(errors.lastName)} helperText={errors.lastName} disabled={isDisabled} slotProps={{ htmlInput: { maxLength: 120, autoComplete: 'family-name' } }} />
            <TextField required fullWidth label="Email address" type="email" value={values.email} onChange={(e) => updateField('email', e.target.value)}
              error={Boolean(errors.email)} helperText={errors.email} disabled={isDisabled} slotProps={{ htmlInput: { maxLength: 180, autoComplete: 'email' } }} />
            <TextField fullWidth label="Phone number" type="tel" value={values.phoneNumber} onChange={(e) => updateField('phoneNumber', e.target.value)}
              error={Boolean(errors.phoneNumber)} helperText={errors.phoneNumber ?? 'Optional. Use international format, e.g. +14165550123.'}
              disabled={isDisabled} slotProps={{ htmlInput: { maxLength: 20, autoComplete: 'tel' } }} />
            <TextField fullWidth label="Country of residence" value={values.countryOfResidence} onChange={(e) => updateField('countryOfResidence', e.target.value)}
              helperText="Optional" disabled={isDisabled} slotProps={{ htmlInput: { maxLength: 80, autoComplete: 'country-name' } }} />
            <TextField fullWidth label="Nationality" value={values.nationality} onChange={(e) => updateField('nationality', e.target.value)}
              helperText="Optional" disabled={isDisabled} slotProps={{ htmlInput: { maxLength: 80 } }} />
          </Box>
        </Card>

        {allowWallet && <Card variant="outlined" sx={{ mb: 3 }}>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ p: { xs: 2.5, md: 3 } }}>
            <Box sx={(theme) => ({ width: 40, height: 40, display: 'grid', placeItems: 'center', borderRadius: 2,
              bgcolor: theme.palette.mode === 'dark' ? '#39365f' : '#eeedff', color: 'primary.main' })}>
              <AccountBalanceWalletOutlinedIcon />
            </Box>
            <Box>
              <Typography component="h2" variant="h6">Wallet setup</Typography>
              <Typography variant="body2" color="text.secondary">Choose whether to create wallets for this user now.</Typography>
            </Box>
          </Stack>
          <Divider />
          <Box sx={{ p: { xs: 2.5, md: 3 } }}>
            {currencyError && <Alert severity="warning" sx={{ mb: 2 }}>{currencyError}</Alert>}
            {currenciesLoading && <LoadingStatus label="Loading wallet currencies…" />}
            <FormControlLabel
              control={<Switch checked={values.createWallet} disabled={isDisabled || currenciesLoading || Boolean(currencyError) || availableCurrencies.length === 0} onChange={(e) => {
                setValues((current) => ({ ...current, createWallet: e.target.checked }));
                setErrors((current) => ({ ...current, currencies: undefined }));
              }} />}
              label="Create wallets for this user"
              sx={{ '& .MuiFormControlLabel-label': { fontWeight: 650 } }}
            />
            {values.createWallet && (
              <Box sx={(theme) => ({ mt: 2, p: 2, bgcolor: theme.palette.mode === 'dark' ? '#252f42' : '#f8f9fc',
                border: '1px solid', borderColor: 'divider', borderRadius: 2 })}>
                <FormControl component="fieldset" error={Boolean(errors.currencies)} disabled={isDisabled}>
                  <FormLabel component="legend" sx={{ color: 'text.primary', fontWeight: 650, p: 0 }}>Wallet currencies</FormLabel>
                  <FormHelperText sx={{ mx: 0 }}>Select at least one currency. A separate wallet is created for each selection.</FormHelperText>
                  <FormGroup row>
                    {availableCurrencies.map((currency) => <FormControlLabel key={currency} control={<Checkbox checked={values.currencies.includes(currency)} onChange={(e) => updateCurrency(currency, e.target.checked)} />} label={currency} />)}
                  </FormGroup>
                  {errors.currencies && <FormHelperText sx={{ mx: 0 }}>{errors.currencies}</FormHelperText>}
                </FormControl>
              </Box>
            )}
          </Box>
        </Card>}

        <Stack direction={{ xs: 'column-reverse', sm: 'row' }} justifyContent="flex-end" spacing={1.5}>
          <Button component={RouterLink} to="/users-wallets" disabled={isDisabled}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={isDisabled} sx={{ px: 3, ...(isSubmitting && { '&.Mui-disabled': { bgcolor: 'primary.main', color: 'primary.contrastText' } }) }}
            startIcon={isSubmitting ? <CircularProgress size={16} color="inherit" aria-hidden="true" /> : undefined}>
            {isSubmitting ? <span role="status" aria-live="polite">Creating…</span> : isBlocked ? 'Check creation result' : values.createWallet ? 'Create user and wallets' : 'Create user'}
          </Button>
        </Stack>
      </Box>
    </Box>
  );
}
