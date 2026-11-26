import { useEffect, useId, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControl, FormControlLabel, FormGroup, FormHelperText, FormLabel, Typography,
} from '@mui/material';
import type { WalletSummary } from '../types';

type WalletCurrency = WalletSummary['currency'];

interface CreateWalletDialogProps {
  open: boolean;
  onClose: () => void;
  onCreate: (currencies: WalletCurrency[]) => void | Promise<void>;
  isSubmitting?: boolean;
  error?: ReactNode;
  userName?: string;
}

export default function CreateWalletDialog({
  open, onClose, onCreate, isSubmitting = false, error, userName,
}: CreateWalletDialogProps) {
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
  }, [open]);

  function toggleCurrency(currency: WalletCurrency, checked: boolean) {
    setCurrencies((current) => checked
      ? [...current, currency]
      : current.filter((item) => item !== currency));
    setSelectionError(false);
    setUnexpectedError(false);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (currencies.length === 0) {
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
        <DialogTitle id={titleId}>Create sample wallets</DialogTitle>
        <DialogContent>
          <Alert severity="info" sx={{ mb: 2.5 }}>
            Sample data only. These wallets are saved in this browser and are not created in the Wallet service.
          </Alert>
          {userName && <Typography sx={{ mb: 2 }}>Create wallets for <strong>{userName}</strong>.</Typography>}
          {error && <Alert severity="error" sx={{ mb: 2 }} role="alert">{error}</Alert>}
          {unexpectedError && <Alert severity="error" sx={{ mb: 2 }} role="alert">
            Unable to create sample wallets. Please try again.
          </Alert>}
          <FormControl component="fieldset" error={selectionError} disabled={isSubmitting}
            aria-describedby={selectionError ? `${instructionsId} ${errorId}` : instructionsId}>
            <FormLabel component="legend" sx={{ color: 'text.primary', fontWeight: 650, p: 0 }}>
              Wallet currencies
            </FormLabel>
            <FormHelperText id={instructionsId} sx={{ mx: 0 }}>
              Select at least one currency. Each wallet starts with a zero balance.
            </FormHelperText>
            <FormGroup row>
              <FormControlLabel label="CAD" control={<Checkbox checked={currencies.includes('CAD')}
                onChange={(event) => toggleCurrency('CAD', event.target.checked)} />} />
              <FormControlLabel label="NGN" control={<Checkbox checked={currencies.includes('NGN')}
                onChange={(event) => toggleCurrency('NGN', event.target.checked)} />} />
            </FormGroup>
            {selectionError && <FormHelperText id={errorId} sx={{ mx: 0 }}>
              Select at least one currency.
            </FormHelperText>}
          </FormControl>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={onClose} disabled={isSubmitting}>Cancel</Button>
          <Button type="submit" variant="contained" disabled={isSubmitting}>
            {isSubmitting ? 'Creating…' : 'Create sample wallets'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
