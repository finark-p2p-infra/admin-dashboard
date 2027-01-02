import { useState } from 'react';
import { Box, Button, Stack, TextField, Typography } from '@mui/material';
import { useAdminPermission } from '../../../shared/http/AdminReadAccess';
import { customerId, walletGrants } from '../api/usersApi';
import WalletBalances from '../components/WalletBalances';
import WalletHistory from '../components/WalletHistory';

/** Look up a known ID without searching profiles, persisting selections or inferring customer existence. */
export default function WalletLookupPage() {
  const [input, setInput] = useState('');
  const [selected, setSelected] = useState('');
  const balances = useAdminPermission(walletGrants.balances);
  const history = useAdminPermission(walletGrants.ledger);
  const id = input.trim().toLowerCase();
  const valid = customerId.test(id);
  return <Box>
    <Typography component="h1" variant="h4" sx={{ mb: 1 }}>Customer wallets</Typography>
    <Typography color="text.secondary" sx={{ mb: 3 }}>Enter a customer ID to review the associated wallets.</Typography>
    <Stack component="form" direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 3, alignItems: 'start' }}
      onSubmit={event => { event.preventDefault(); if (valid) setSelected(id); }}>
      <TextField label="Customer ID" size="small" value={input} autoComplete="off"
        error={Boolean(id) && !valid} helperText={id && !valid ? 'Enter the full customer UUID.' : undefined}
        sx={{ width: { xs: '100%', sm: 420 } }}
        onChange={event => { setInput(event.target.value); setSelected(''); }} />
      <Button type="submit" variant="contained" disabled={!valid}>View wallets</Button>
    </Stack>
    {selected && balances && <WalletBalances key={selected} user={{ id: selected, name: selected }} />}
    {selected && history && <WalletHistory key={selected} userId={selected} />}
  </Box>;
}
