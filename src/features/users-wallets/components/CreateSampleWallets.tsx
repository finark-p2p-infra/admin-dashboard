import { useMemo, useState } from 'react';
import { Button } from '@mui/material';
import { useSampleUsers } from '../data/SampleUsersContext';
import { SAMPLE_WALLET_CURRENCIES } from '../data/sampleWalletCurrencies';
import type { UserRecord, WalletSummary } from '../types';
import CreateWalletDialog from './CreateWalletDialog';

/** Start the browser-only wallet flow using currencies not already held. */
export default function CreateSampleWallets({ user }: { user: UserRecord }) {
  const { createWallets } = useSampleUsers();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const availableCurrencies = useMemo(() => {
    return SAMPLE_WALLET_CURRENCIES.filter((currency) => !user.wallets.some((wallet) => wallet.currency === currency));
  }, [user.wallets]);

  function handleCreate(currencies: WalletSummary['currency'][]) {
    setError('');
    try {
      createWallets(user.id, currencies);
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create sample wallets.');
    }
  }

  return (
    <>
      <Button size="small" variant="outlined" onClick={() => { setError(''); setOpen(true); }}>
        Create wallet
      </Button>
      <CreateWalletDialog open={open} onClose={() => setOpen(false)} onCreate={handleCreate} error={error}
        userName={user.name} availableCurrencies={availableCurrencies} />
    </>
  );
}
