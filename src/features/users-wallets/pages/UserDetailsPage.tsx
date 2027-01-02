import type { AdminSession } from '../../session/sessionApi';
import { rehearsal } from '../../../shared/fullAmount';
import { useAdminPermission, useAdminRead } from '../../../shared/http/AdminReadAccess';
import { customerId, profileGrants } from '../api/usersApi';
import { useEffect, useState } from 'react';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import {
  Alert, Avatar, Box, Button, Card, Chip, Divider, Stack, Typography,
} from '@mui/material';
import { Link as RouterLink, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { ApiError, currencyMetadataQuery, getAvailability, getUser, mapWallets, withReference } from '../api/usersApi';
import UpdateProfileDialog from '../components/UpdateProfileDialog';
import WalletActions from '../components/WalletActions';
import CreateWallets from '../components/CreateWallets';
import WalletHistory from '../components/WalletHistory';

/** Derive avatar initials from the user's display name. */
const initials = (name: string) => name.split(' ').map((part) => part[0]).join('');

/** Format the service timestamp in local time, falling back to the existing display value if unavailable. */
function formatJoinedDate(createdAt: string | undefined, fallback: string): string {
  if (!createdAt) return fallback;
  const date = new Date(createdAt);
  return Number.isNaN(date.getTime()) ? fallback : new Intl.DateTimeFormat('en-US', {
    month: 'long', day: 'numeric', year: 'numeric',
  }).format(date);
}

/** Distinguish a confirmed missing profile from a route failure and show wallet recovery separately. */
export default function UserDetailsPage({ session, recheck }: { session?: AdminSession; recheck?: () => void }) {
  const { userId } = useParams<{ userId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const [updateOpen, setUpdateOpen] = useState(false);
  const canUpdate = useAdminPermission(profileGrants.update);
  const profile = useAdminRead(profileGrants.read, ['user', userId], signal => getUser(userId!, signal),
    Boolean(userId && (rehearsal || customerId.test(userId))));
  const availability = useQuery({ queryKey: ['wallet-availability', userId], queryFn: () => getAvailability(userId!), enabled: rehearsal && Boolean(userId), retry: false });
  const user = profile.isError ? undefined : profile.data;
  const units = useQuery({ ...currencyMetadataQuery, enabled: rehearsal }).data?.minorUnits;
  const wallets = availability.data ? mapWallets(availability.data, units) : [];

  useEffect(() => {
    setUpdateOpen(false);
    window.scrollTo(0, 0);
  }, [userId]);

  const backLink = (
    <Button component={RouterLink} to="/users-wallets" startIcon={<ArrowBackRoundedIcon />} sx={{ mb: 2, ml: -1 }}>
      Back to users
    </Button>
  );

  if (profile.isFetching && !profile.data) return <Box>{backLink}<LoadingStatus label="Loading user…" /></Box>;
  if (!user) {
    const missing = profile.error instanceof ApiError && profile.error.status === 404 && profile.error.code === 'USER_NOT_FOUND';
    return (
      <Box>
        {backLink}
        <Typography variant="h4" component="h1" sx={{ mb: 1 }}>{missing ? 'User not found' : 'Unable to load user'}</Typography>
        {profile.error instanceof ApiError && profile.error.correlationId &&
          <Typography role="alert" sx={{ overflowWrap: 'anywhere' }}>Reference {profile.error.correlationId}</Typography>}
        <Button onClick={() => void profile.refetch()}>Retry</Button>
      </Box>
    );
  }

  return (
    <Box>
      {backLink}
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 3 }}>
        <Box>
          <Typography variant="h4" component="h1" sx={{ mb: 0.75 }}>User details</Typography>
          <Typography color="text.secondary">{rehearsal ? 'Review the user’s profile, wallets, and recent activity.' : 'Review the customer’s profile and verification status.'}</Typography>
        </Box>
        <Chip label={user.status} size="small" sx={(theme) => ({ alignSelf: { xs: 'flex-start', sm: 'center' }, fontWeight: 650,
          color: theme.palette.mode === 'dark'
            ? user.status === 'Active' ? '#9ce8c5' : '#ffd19c'
            : user.status === 'Active' ? '#087a5b' : '#a24d21',
          bgcolor: theme.palette.mode === 'dark'
            ? user.status === 'Active' ? '#174739' : '#513720'
            : user.status === 'Active' ? '#e5f6ee' : '#fff2e6' })} />
      </Stack>

      {location.state?.created && !location.state.walletError && <Alert severity="success" sx={{ mb: 3 }}>User created successfully.</Alert>}

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: rehearsal ? 'minmax(0, 1fr) minmax(0, 1fr)' : 'minmax(0, 1fr)' }, gap: 2.5 }}>
        <Card variant="outlined" component="section" aria-labelledby="profile-heading" sx={{ p: { xs: 2.5, md: 3 } }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={2}>
            <Typography id="profile-heading" variant="h6" component="h2">Profile</Typography>
            {canUpdate && user.status === 'Active' &&
              <Button variant="outlined" size="small" onClick={() => setUpdateOpen(true)}>Update</Button>}
          </Stack>
          {canUpdate && user.status === 'Active' && <UpdateProfileDialog key={user.id} open={updateOpen} session={session}
            recheck={recheck} onClose={() => setUpdateOpen(false)} user={user} />}
          <Stack direction="row" spacing={2} alignItems="center" sx={{ my: 2.5 }}>
            <Avatar sx={(theme) => ({ width: 52, height: 52, bgcolor: theme.palette.mode === 'dark' ? '#39365f' : '#e9e8ff',
              color: theme.palette.mode === 'dark' ? '#d0d0ff' : '#5144bf', fontWeight: 700 })}>
              {initials(user.name)}
            </Avatar>
            <Box sx={{ minWidth: 0 }}>
              <Typography fontWeight={700}>{user.name}</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{user.email}</Typography>
            </Box>
          </Stack>
          <Divider sx={{ mb: 2 }} />
          <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'minmax(90px, 1fr) minmax(0, 2fr)', gap: 1.5, m: 0,
            '& dt': { color: 'text.secondary', fontSize: '0.875rem' }, '& dd': { m: 0, fontSize: '0.875rem', fontWeight: 600, overflowWrap: 'anywhere' } }}>
            <Typography component="dt">User ID</Typography><Typography component="dd">{user.id}</Typography>
            <Typography component="dt">Full name</Typography><Typography component="dd">{user.name}</Typography>
            <Typography component="dt">Email</Typography><Typography component="dd">{user.email}</Typography>
            <Typography component="dt">Status</Typography><Typography component="dd">{user.status}</Typography>
            <Typography component="dt">Joined</Typography><Typography component="dd">{formatJoinedDate(user.createdAt, user.joined)}</Typography>
            <Typography component="dt">Phone number</Typography><Typography component="dd">{user.phoneNumber || 'Not provided'}</Typography>
            <Typography component="dt">Country of residence</Typography><Typography component="dd">{user.countryOfResidence || 'Not provided'}</Typography>
            <Typography component="dt">Nationality</Typography><Typography component="dd">{user.nationality || 'Not provided'}</Typography>
            <Typography component="dt">KYC status</Typography><Typography component="dd">{user.kycStatus || 'Not provided'}</Typography>
          </Box>
        </Card>

        {rehearsal && <Card variant="outlined" component="section" aria-labelledby="wallets-heading" sx={{ p: { xs: 2.5, md: 3 } }}>
          <CreateWallets key={user.id} user={user} headingId="wallets-heading" initialError={location.state?.walletError} onSuccess={() => {
            // A successful retry resolves the wallet warning from the creation redirect.
            if (location.state?.walletError) navigate(
              { pathname: location.pathname, search: location.search, hash: location.hash },
              { replace: true, state: { ...location.state, walletError: undefined } },
            );
          }} />
          {availability.isFetching ? <LoadingStatus label="Loading wallets…" /> : availability.isError ? (
            <Alert severity="error" sx={{ overflowWrap: 'anywhere' }}>{withReference('Unable to load wallets.', availability.error)} <Button size="small" onClick={() => void availability.refetch()}>Retry</Button></Alert>
          ) : wallets.length === 0 ? (
            <Typography variant="body2" color="text.secondary">No wallets for this user.</Typography>
          ) : (
            <Stack spacing={1.5}>
              {wallets.map((wallet) => (
                <Box key={wallet.currency} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 2 }}>
                  <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1.5 }}>
                    <Typography fontWeight={700}>{wallet.currency} wallet</Typography>
                    <WalletActions currency={wallet.currency} />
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
        </Card>}
      </Box>

      {rehearsal && <WalletHistory key={user.id} userId={user.id} units={units} />}
    </Box>
  );
}
