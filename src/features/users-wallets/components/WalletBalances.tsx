import { Alert, Box, Button, Card, Stack, Typography } from '@mui/material';
import { useLocation, useNavigate } from 'react-router-dom';
import { rehearsal } from '../../../shared/fullAmount';
import { useAdminPermission, useAdminRead } from '../../../shared/http/AdminReadAccess';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import type { AdminSession } from '../../session/sessionApi';
import { getAvailability, getCurrencyMetadata, mapWallets, walletGrants, withReference } from '../api/usersApi';
import type { UserRecord } from '../types';
import CreateWallets from './CreateWallets';
import WalletActions from './WalletActions';

/** Bind balances to a selected customer ID without fetching a profile or enabling balance adjustments. */
export default function WalletBalances({ user, session, recheck }: {
  user: Pick<UserRecord, 'id' | 'name'>;
  session?: AdminSession;
  recheck?: () => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const canCreate = useAdminPermission(walletGrants.create) && (rehearsal || Boolean(session));
  const availability = useAdminRead(walletGrants.balances, ['wallet-availability', user.id],
    signal => getAvailability(user.id, signal));
  const units = useAdminRead(walletGrants.balances, ['wallet-currencies'], getCurrencyMetadata).data?.minorUnits;
  const wallets = availability.data ? mapWallets(availability.data, units) : [];

  return <Card variant="outlined" component="section" aria-labelledby="wallets-heading" sx={{ p: { xs: 2.5, md: 3 } }}>
    {canCreate ? <CreateWallets session={session} recheck={recheck} user={user} headingId="wallets-heading" initialError={location.state?.walletError} onSuccess={() => {
      // A successful retry resolves the wallet warning from the creation redirect.
      if (location.state?.walletError) navigate(
        { pathname: location.pathname, search: location.search, hash: location.hash },
        { replace: true, state: { ...location.state, walletError: undefined } },
      );
    }} /> : <Typography variant="h6" component="h2" id="wallets-heading" sx={{ mb: 2 }}>Wallet balances</Typography>}
    {availability.isFetching ? <LoadingStatus label="Loading wallets…" /> : availability.isError ? (
      <Alert severity="error" sx={{ overflowWrap: 'anywhere' }}>{withReference('Unable to load wallets.', availability.error)} <Button size="small" onClick={() => void availability.refetch()}>Retry</Button></Alert>
    ) : wallets.length === 0 ? (
      <Typography variant="body2" color="text.secondary">No wallets found for this customer ID.</Typography>
    ) : (
      <Stack spacing={1.5}>
        {wallets.map((wallet) => (
          <Box key={wallet.currency} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 2 }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1.5 }}>
              <Typography fontWeight={700}>{wallet.currency} wallet</Typography>
              {rehearsal && <WalletActions currency={wallet.currency} />}
            </Stack>
            <Stack direction="row" justifyContent="space-between" spacing={2}>
              <Typography variant="body2" color="text.secondary">Available</Typography>
              <Typography variant="body2" fontWeight={650}>{wallet.available} {wallet.currency}</Typography>
            </Stack>
            <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ mt: 0.75 }}>
              <Typography variant="body2" color="text.secondary">Reserved</Typography>
              <Typography variant="body2" fontWeight={650}>{wallet.reserved} {wallet.currency}</Typography>
            </Stack>
          </Box>
        ))}
      </Stack>
    )}
  </Card>;
}
