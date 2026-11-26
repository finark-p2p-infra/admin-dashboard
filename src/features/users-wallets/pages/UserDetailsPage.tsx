import { useEffect, useState } from 'react';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import AccountBalanceWalletOutlinedIcon from '@mui/icons-material/AccountBalanceWalletOutlined';
import {
  Alert, Avatar, Box, Button, Card, Chip, Divider, Stack, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, Typography,
} from '@mui/material';
import { Link as RouterLink, useLocation, useParams } from 'react-router-dom';
import { useSampleUsers } from '../data/SampleUsersContext';
import UpdateProfileDialog from '../components/UpdateProfileDialog';
import WalletActions from '../components/WalletActions';
import CreateSampleWallets from '../components/CreateSampleWallets';

const initials = (name: string) => name.split(' ').map((part) => part[0]).join('');

export default function UserDetailsPage() {
  const { userId } = useParams<{ userId: string }>();
  const location = useLocation();
  const [updateOpen, setUpdateOpen] = useState(false);
  const { users, storageError } = useSampleUsers();
  const user = users.find((record) => record.id === userId);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [userId]);

  const backLink = (
    <Button component={RouterLink} to="/users-wallets" startIcon={<ArrowBackRoundedIcon />} sx={{ mb: 2, ml: -1 }}>
      Back to users
    </Button>
  );

  if (!user) {
    return (
      <Box>
        {backLink}
        <Typography variant="h4" component="h1" sx={{ mb: 1 }}>User not found</Typography>
        {storageError && <Alert severity="warning" sx={{ mb: 2 }}>{storageError}</Alert>}
        <Typography color="text.secondary">This user is not available in the sample data.</Typography>
      </Box>
    );
  }

  return (
    <Box>
      {backLink}
      <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ mb: 3 }}>
        <Box>
          <Typography variant="h4" component="h1" sx={{ mb: 0.75 }}>User details</Typography>
          <Typography color="text.secondary">Review the user’s profile, wallets, and recent activity.</Typography>
        </Box>
        <Chip label={user.status} size="small" sx={(theme) => ({ alignSelf: { xs: 'flex-start', sm: 'center' }, fontWeight: 650,
          color: theme.palette.mode === 'dark'
            ? user.status === 'Active' ? '#9ce8c5' : '#ffd19c'
            : user.status === 'Active' ? '#087a5b' : '#a24d21',
          bgcolor: theme.palette.mode === 'dark'
            ? user.status === 'Active' ? '#174739' : '#513720'
            : user.status === 'Active' ? '#e5f6ee' : '#fff2e6' })} />
      </Stack>

      <Alert severity="info" sx={{ mb: 3 }}>
        Sample data for the dashboard preview. This page is not connected to your APIs yet.
      </Alert>

      {location.state?.sampleCreated && <Alert severity="success" sx={{ mb: 3 }}>
        Sample user created in this browser.
      </Alert>}

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 1fr) minmax(0, 1fr)' }, gap: 2.5 }}>
        <Card variant="outlined" component="section" aria-labelledby="profile-heading" sx={{ p: { xs: 2.5, md: 3 } }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={2}>
            <Typography id="profile-heading" variant="h6" component="h2">Profile</Typography>
            <Button variant="outlined" size="small" onClick={() => setUpdateOpen(true)}>Update</Button>
          </Stack>
          <UpdateProfileDialog open={updateOpen} onClose={() => setUpdateOpen(false)} user={user} />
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
            <Typography component="dt">Joined</Typography><Typography component="dd">{user.joined}</Typography>
            <Typography component="dt">Phone number</Typography><Typography component="dd">{user.phoneNumber || 'Not available in sample data'}</Typography>
            <Typography component="dt">Country of residence</Typography><Typography component="dd">{user.countryOfResidence || 'Not available in sample data'}</Typography>
            <Typography component="dt">Nationality</Typography><Typography component="dd">{user.nationality || 'Not available in sample data'}</Typography>
            <Typography component="dt">KYC status</Typography><Typography component="dd">{user.kycStatus || 'Not available in sample data'}</Typography>
          </Box>
        </Card>

        <Card variant="outlined" component="section" aria-labelledby="wallets-heading" sx={{ p: { xs: 2.5, md: 3 } }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 2.5 }}>
            <Stack direction="row" spacing={1} alignItems="center">
              <AccountBalanceWalletOutlinedIcon sx={{ color: 'text.secondary', fontSize: 21 }} />
              <Typography id="wallets-heading" variant="h6" component="h2">Wallet balances</Typography>
            </Stack>
            <CreateSampleWallets key={user.id} user={user} />
          </Stack>
          {user.wallets.length === 0 ? (
            <Typography variant="body2" color="text.secondary">No wallets in the sample data.</Typography>
          ) : (
            <Stack spacing={1.5}>
              {user.wallets.map((wallet) => (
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
        </Card>
      </Box>

      <Card variant="outlined" component="section" aria-labelledby="activity-heading" sx={{ mt: 2.5 }}>
        <Box sx={{ p: { xs: 2.5, md: 3 } }}>
          <Typography id="activity-heading" variant="h6" component="h2">Recent activity</Typography>
          <Typography variant="body2" color="text.secondary">Transactions in the sample data.</Typography>
        </Box>
        <Divider />
        {user.activity.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ p: 3 }}>No recent activity in the sample data.</Typography>
        ) : (
          <TableContainer>
            <Table aria-label="Recent activity" sx={{ minWidth: 600 }}>
              <TableHead>
                <TableRow sx={(theme) => ({ bgcolor: theme.palette.mode === 'dark' ? '#252f42' : '#f8f9fc' })}>
                  <TableCell>Activity</TableCell><TableCell>Reference</TableCell><TableCell>Date</TableCell>
                  <TableCell>Status</TableCell><TableCell align="right">Amount</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {user.activity.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell>{item.title}</TableCell><TableCell>{item.id}</TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{item.date}</TableCell><TableCell>{item.status}</TableCell>
                    <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{item.amount}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Card>
    </Box>
  );
}
