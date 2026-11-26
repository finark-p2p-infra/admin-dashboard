import { useState } from 'react';
import { Button } from '@mui/material';
import { useSampleUsers } from '../data/SampleUsersContext';
import type { UserRecord, WalletSummary } from '../types';
import CreateWalletDialog from './CreateWalletDialog';

/** Start the browser-only wallet flow for a user without sample wallets. */
export default function CreateSampleWallets({ user }: { user: UserRecord }) {
  const { createWallets } = useSampleUsers();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');

  function handleCreate(currencies: WalletSummary['currency'][]) {
    setError('');
    try {
      createWallets(user.id, currencies);
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to create sample wallets.');
    }
  }

  if (user.wallets.length > 0) return null;

  return (
    <>
      <Button size="small" variant="outlined" onClick={() => { setError(''); setOpen(true); }}>
        Create wallet
      </Button>
      <CreateWalletDialog open={open} onClose={() => setOpen(false)} onCreate={handleCreate} error={error} userName={user.name} />
    </>
  );
}
