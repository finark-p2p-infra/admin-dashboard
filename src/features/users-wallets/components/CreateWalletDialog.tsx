import { useEffect, useId, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  Alert, Box, Button, Checkbox, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControl, FormControlLabel, FormGroup, FormHelperText, FormLabel, Typography,
} from '@mui/material';
import type { WalletSummary } from '../types';

type WalletCurrency = WalletSummary['currency'];

interface CreateWalletDialogProps {
  open: boolean;
  onClose: () => void;
  onCreate: (currencies: WalletCurrency[]) => void | Promise<void>;
  availableCurrencies: WalletCurrency[];
  isSubmitting?: boolean;
  error?: ReactNode;
  userName?: string;
}

/** Collect wallet currencies while keeping the dialog disabled during submission. */
export default function CreateWalletDialog({
  open, onClose, onCreate, availableCurrencies, isSubmitting = false, error, userName,
}: CreateWalletDialogProps) {
  const options = [...new Set(availableCurrencies)];
  // Avoid resetting a user's selection merely because the parent re-rendered.
  const optionsKey = options.join('|');
  const [currencies, setCurrencies] = useState<WalletCurrency[]>([]);
  const [selectionError, setSelectionError] = useState(false);
  const [unexpectedError, setUnexpectedError] = useState(false);
  const titleId = useId();
  const instructionsId = useId();
  const errorId = useId();

  useEffect(() => {
    if (open) {
      setCurrencies([]);
      setSelectionError(false);
      setUnexpectedError(false);
    }
  }, [open, optionsKey]);

  /** Update the selection and clear errors after the operator changes a currency. */
  function toggleCurrency(currency: WalletCurrency, checked: boolean) {
    setCurrencies((current) => checked
      ? [...current, currency]
      : current.filter((item) => item !== currency));
    setSelectionError(false);
    setUnexpectedError(false);
  }

  /** Validate the selected currencies against the current options before submitting. */
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (currencies.length === 0 || currencies.some((currency) => !options.includes(currency))) {
      setSelectionError(true);
      return;
    }
    setUnexpectedError(false);
    try {
      await onCreate(currencies);
    } catch {
      setUnexpectedError(true);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={() => { if (!isSubmitting) onClose(); }}
      fullWidth
      maxWidth="sm"
      aria-labelledby={titleId}
    >
      <Box component="form" onSubmit={handleSubmit} noValidate>
        <DialogTitle id={titleId}>Create wallets</DialogTitle>
        <DialogContent>
          <Alert severity="info" sx={{ mb: 2.5 }}>
            Select the currencies to create for this user.
          </Alert>
          {userName && <Typography sx={{ mb: 2 }}>Create wallets for <strong>{userName}</strong>.</Typography>}
          {error && <Alert severity="error" sx={{ mb: 2 }} role="alert">{error}</Alert>}
          {unexpectedError && <Alert severity="error" sx={{ mb: 2 }} role="alert">
            Unable to create wallets. Please try again.
          </Alert>}
          {options.length === 0 ? (
            <Typography color="text.secondary">This user already has wallets for all available currencies.</Typography>
          ) : (
            <FormControl component="fieldset" error={selectionError} disabled={isSubmitting}
              aria-describedby={selectionError ? `${instructionsId} ${errorId}` : instructionsId}>
              <FormLabel component="legend" sx={{ color: 'text.primary', fontWeight: 650, p: 0 }}>
                Wallet currencies
              </FormLabel>
              <FormHelperText id={instructionsId} sx={{ mx: 0 }}>
                Select at least one currency. Each wallet starts with a zero balance.
              </FormHelperText>
              <FormGroup row>
                {options.map((currency) => (
                  <FormControlLabel key={currency} label={currency} control={<Checkbox checked={currencies.includes(currency)}
                    onChange={(event) => toggleCurrency(currency, event.target.checked)} />} />
                ))}
              </FormGroup>
              {selectionError && <FormHelperText id={errorId} sx={{ mx: 0 }}>
                Select at least one available currency.
              </FormHelperText>}
            </FormControl>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={onClose} disabled={isSubmitting}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={isSubmitting || options.length === 0}
            sx={isSubmitting ? { '&.Mui-disabled': { bgcolor: 'primary.main', color: 'primary.contrastText' } } : undefined}
            startIcon={isSubmitting ? <CircularProgress size={16} color="inherit" aria-hidden="true" /> : undefined}>
            {isSubmitting ? <span role="status" aria-live="polite">Creating…</span> : 'Create wallets'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
