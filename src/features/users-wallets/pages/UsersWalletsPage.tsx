import { useEffect, useState } from 'react';
import { rehearsal } from '../../../shared/fullAmount';
import { useAdminRead, useAdminPermission } from '../../../shared/http/AdminReadAccess';
import { profileGrants } from '../api/usersApi';
import { useQuery } from '@tanstack/react-query';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import ArrowOutwardRoundedIcon from '@mui/icons-material/ArrowOutwardRounded';
import CompareArrowsRoundedIcon from '@mui/icons-material/CompareArrowsRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import {
  Alert, Avatar, Box, Button, Card, Chip, Divider, FormControl, InputAdornment,
  InputLabel, MenuItem, Select, Stack, Table, TableBody, TableCell, TableContainer,
  TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import { currencyMetadataQuery, getAvailability, listUsers, mapWallets, withReference } from '../api/usersApi';
import WalletActions from '../components/WalletActions';
import CreateWallets from '../components/CreateWallets';
import type { UserActivity, UserRecord, UserStatus } from '../types';

type StatusFilter = 'All' | UserStatus;
type UserFilters = { search: string; status: StatusFilter; page: number };

/** Derive avatar initials from the user's display name. */
const initials = (name: string) => name.split(' ').map((part) => part[0]).join('');

/** Render a user status with theme-aware colors. */
function UserStatusChip({ status }: { status: UserStatus }) {
  return (
    <Chip
      label={status}
      size="small"
      sx={(theme) => ({
        fontWeight: 650,
        color: theme.palette.mode === 'dark'
          ? status === 'Active' ? '#9ce8c5' : '#ffd19c'
          : status === 'Active' ? '#087a5b' : '#a24d21',
        bgcolor: theme.palette.mode === 'dark'
          ? status === 'Active' ? '#174739' : '#513720'
          : status === 'Active' ? '#e5f6ee' : '#fff2e6',
      })}
    />
  );
}

/** Select the visual icon for an activity type. */
function ActivityIcon({ kind }: { kind: UserActivity['kind'] }) {
  const icon = kind === 'deposit' ? <ArrowDownwardRoundedIcon fontSize="small" />
    : kind === 'exchange' ? <CompareArrowsRoundedIcon fontSize="small" />
      : <ArrowOutwardRoundedIcon fontSize="small" />;
  return (
    <Box sx={(theme) => ({ width: 36, height: 36, flexShrink: 0, display: 'grid', placeItems: 'center',
      borderRadius: '10px', color: theme.palette.mode === 'dark' ? '#d0d0ff' : '#5144bf',
      bgcolor: theme.palette.mode === 'dark' ? '#39365f' : '#f0efff' })} aria-hidden="true">
      {icon}
    </Box>
  );
}

/** Show the selected profile and an independent, traceable wallet availability result. */
function UserDetails({ user }: { user: UserRecord }) {
  const availability = useQuery({ queryKey: ['wallet-availability', user.id], queryFn: () => getAvailability(user.id), retry: false });
  const units = useQuery(currencyMetadataQuery).data?.minorUnits;
  const wallets = availability.data ? mapWallets(availability.data, units) : [];
  return (
    <Card component="aside" variant="outlined" sx={{ p: { xs: 2.5, md: 3 }, height: 'fit-content' }} aria-label="Selected user details">
      <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={2}>
        <Typography variant="h6" fontWeight={700}>User details</Typography>
        <UserStatusChip status={user.status} />
      </Stack>

      <Stack direction="row" spacing={1.75} alignItems="center" sx={{ mt: 2.5, mb: 2.5 }}>
        <Avatar sx={(theme) => ({ width: 48, height: 48, bgcolor: theme.palette.mode === 'dark' ? '#39365f' : '#e9e8ff',
          color: theme.palette.mode === 'dark' ? '#d0d0ff' : '#5144bf', fontWeight: 700 })}>
          {initials(user.name)}
        </Avatar>
        <Box sx={{ minWidth: 0 }}>
          <Typography fontWeight={700}>{user.name}</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{user.email}</Typography>
        </Box>
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 1.25, mb: 2.5 }}>
        <Typography variant="body2" color="text.secondary">User ID</Typography>
        <Typography variant="body2" fontWeight={600}>{user.id}</Typography>
        <Typography variant="body2" color="text.secondary">Joined</Typography>
        <Typography variant="body2" fontWeight={600}>{user.joined}</Typography>
      </Box>

      <Divider />
      <Box sx={{ mt: 2.5 }}><CreateWallets key={user.id} user={user} compact /></Box>
      <Stack spacing={1.25}>
        {availability.isFetching && <LoadingStatus label="Loading wallets…" />}
        {availability.isError && !availability.isFetching && <Alert severity="error" sx={{ overflowWrap: 'anywhere' }}>
          {withReference('Unable to load wallets.', availability.error)} <Button size="small" onClick={() => void availability.refetch()}>Retry</Button>
        </Alert>}
        {availability.isSuccess && !availability.isFetching && wallets.length === 0 && (
          <Typography variant="body2" color="text.secondary">No wallets for this user.</Typography>
        )}
        {availability.isSuccess && !availability.isFetching && wallets.map((wallet) => (
          <Box key={wallet.currency} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.75 }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1} sx={{ mb: 1 }}>
              <Typography variant="body2" fontWeight={700}>{wallet.currency} wallet</Typography>
              <WalletActions currency={wallet.currency} />
            </Stack>
            <Stack direction="row" justifyContent="space-between" spacing={1}>
              <Typography variant="body2" color="text.secondary">Available</Typography>
              <Typography variant="body2" fontWeight={650}>{wallet.available} {wallet.currency}</Typography>
            </Stack>
            <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ mt: 0.5 }}>
              <Typography variant="body2" color="text.secondary">Reserved</Typography>
              <Typography variant="body2" fontWeight={600}>{wallet.reserved} {wallet.currency}</Typography>
            </Stack>
          </Box>
        ))}
      </Stack>

      <Divider sx={{ mt: 2.5 }} />
      <Typography variant="subtitle1" fontWeight={700} sx={{ mt: 2.5, mb: 1.75 }}>Recent activity</Typography>
      {user.activity.length === 0 ? (
        <Typography variant="body2" color="text.secondary">Activity is not connected yet.</Typography>
      ) : (
        <Stack spacing={2}>
          {user.activity.map((item) => (
            <Stack key={item.id} direction="row" spacing={1.25} alignItems="flex-start">
              <ActivityIcon kind={item.kind} />
              <Box sx={{ minWidth: 0, flex: 1 }}>
                <Typography variant="body2" fontWeight={650}>{item.title}</Typography>
                <Typography variant="caption" color="text.secondary">{item.id} · {item.date}</Typography>
                <Typography variant="caption" display="block" color="text.secondary">{item.status}</Typography>
              </Box>
              <Typography variant="body2" fontWeight={650} sx={{ whiteSpace: 'nowrap' }}>{item.amount}</Typography>
            </Stack>
          ))}
        </Stack>
      )}
    </Card>
  );
}

/** Keep results stable while searching and display the reference for a failed user lookup. */
export default function UsersWalletsPage() {
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState<UserFilters>({ search: '', status: 'All', page: 0 });
  const [selectedId, setSelectedId] = useState('');
  const normalizedSearch = search.trim();

  useEffect(() => {
    // Commit the term and reset the page together, avoiding requests for the previous term's first page.
    const timer = window.setTimeout(() => {
      setFilters((current) => current.search === normalizedSearch ? current : { ...current, search: normalizedSearch, page: 0 });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [normalizedSearch]);

  const canCreate = useAdminPermission(profileGrants.create);
  const result = useAdminRead(profileGrants.read, ['users', filters.search, filters.status, filters.page],
    signal => listUsers(filters.search, filters.status, filters.page, signal));
  const updating = normalizedSearch !== filters.search || result.isFetching;
  const showError = result.isError && !updating;
  const visibleUsers = updating || showError ? [] : result.data?.content ?? [];
  const selectedUser = rehearsal ? visibleUsers.find(user => user.id === selectedId) ?? visibleUsers[0] : undefined;

  return (
    <Box>
      <Box sx={{ mb: 3 }}>
        <Typography variant="h4" component="h1" fontWeight={750} sx={{ letterSpacing: '-0.035em', mb: 0.75 }}>
          {rehearsal ? 'Users & wallets' : 'Customers'}
        </Typography>
        <Typography color="text.secondary">{rehearsal ? 'Find a user and review their wallet balances and activity.' : 'Find a customer by name or email and review their profile.'}</Typography>
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: rehearsal ? 'minmax(0, 1fr) 360px' : 'minmax(0, 1fr)' },
        alignItems: 'start', gap: 2.5 }}>
        <Card variant="outlined" sx={{ minWidth: 0 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between"
            alignItems={{ xs: 'stretch', sm: 'center' }} sx={{ p: { xs: 2, md: 2.5 } }}>
            <Box>
              <Typography variant="h6" fontWeight={700}>All users</Typography>
              <Typography variant="body2" color="text.secondary">Browse accounts</Typography>
            </Box>
            {!rehearsal && canCreate && <Button component={RouterLink} to="/users-wallets/new" variant="contained">Create customer</Button>}
          </Stack>
          <Divider />
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ p: { xs: 2, md: 2.5 } }}>
            <TextField
              fullWidth size="small" value={search} onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by name or email"
              slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchRoundedIcon color="action" /></InputAdornment> },
                htmlInput: { 'aria-label': 'Search users by name or email' } }}
            />
            <FormControl size="small" sx={{ minWidth: { xs: '100%', sm: 150 } }}>
              <InputLabel id="user-status-filter-label">Status</InputLabel>
              <Select labelId="user-status-filter-label" value={filters.status} label="Status"
                onChange={(event) => setFilters({ search: normalizedSearch, status: event.target.value as StatusFilter, page: 0 })}>
                <MenuItem value="All">All statuses</MenuItem>
                <MenuItem value="Active">Active</MenuItem>
                <MenuItem value="Suspended">Suspended</MenuItem>
                <MenuItem value="PENDING_VERIFICATION">Pending verification</MenuItem>
                <MenuItem value="LOCKED">Locked</MenuItem>
              </Select>
            </FormControl>
          </Stack>
          <Box sx={{ px: { xs: 2, md: 2.5 }, pb: 1, minHeight: 32 }} aria-live="polite">
            {showError ? <Alert severity="error">{withReference('Unable to load users.', result.error)} <Button onClick={() => void result.refetch()}>Retry</Button></Alert>
              : updating ? <LoadingStatus label={result.data ? 'Updating results…' : 'Loading users…'} /> : null}
          </Box>

          <TableContainer aria-busy={updating}>
            <Table aria-label="Users" sx={{ minWidth: { xs: 600, lg: 0 } }}>
              <TableHead>
                <TableRow sx={(theme) => ({ bgcolor: theme.palette.mode === 'dark' ? '#252f42' : '#f8f9fc' })}>
                  <TableCell>User</TableCell><TableCell>Status</TableCell><TableCell>Joined</TableCell><TableCell align="right">Action</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {visibleUsers.map((user) => (
                  <TableRow
                    key={user.id}
                    selected={selectedUser?.id === user.id}
                    hover
                    tabIndex={rehearsal ? 0 : undefined}
                    aria-label={rehearsal ? `Select ${user.name} for a summary` : undefined}
                    aria-selected={selectedUser?.id === user.id}
                    onClick={() => rehearsal ? setSelectedId(user.id) : navigate('/users-wallets/' + user.id)}
                    onKeyDown={(event) => {
                      if (rehearsal && event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                        event.preventDefault();
                        setSelectedId(user.id);
                      }
                    }}
                    sx={(theme) => ({ cursor: 'pointer', '&:focus-visible': { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: '-2px' } })}
                  >
                    <TableCell>
                      <Stack direction="row" spacing={1.5} alignItems="center">
                        <Avatar sx={(theme) => ({ width: 38, height: 38, bgcolor: theme.palette.mode === 'dark' ? '#39365f' : '#efeffb',
                          color: theme.palette.mode === 'dark' ? '#d0d0ff' : '#5144bf', fontSize: 13, fontWeight: 700 })}>
                          {initials(user.name)}
                        </Avatar>
                        <Box>
                          <Typography variant="body2" fontWeight={700}>{user.name}</Typography>
                          <Typography variant="caption" color="text.secondary">{user.email}</Typography>
                        </Box>
                      </Stack>
                    </TableCell>
                    <TableCell><UserStatusChip status={user.status} /></TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>{user.joined}</TableCell>
                    <TableCell align="right">
                      <Button
                        size="small"
                        component={RouterLink}
                        to={`/users-wallets/${encodeURIComponent(user.id)}`}
                        onClick={(event) => event.stopPropagation()}
                        onKeyDown={(event) => event.stopPropagation()}
                        aria-label={`View full profile for ${user.name}`}
                      >
                        View
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
                {result.isSuccess && !updating && visibleUsers.length === 0 && (
                  <TableRow><TableCell colSpan={4} align="center" sx={{ py: 5 }}>
                    <Typography fontWeight={600}>No users found</Typography>
                    <Typography variant="body2" color="text.secondary">Try a different search or status.</Typography>
                  </TableCell></TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
          <Typography variant="body2" color="text.secondary" sx={{ p: 2.5 }} aria-live="polite">
            {showError ? 'User results are unavailable.' : !result.data ? 'Loading users…' : `Showing ${visibleUsers.length} of ${result.data.totalElements} users`}
          </Typography>
          <Stack direction="row" spacing={1} sx={{ px: 2.5, pb: 2.5 }}>
            <Button disabled={showError || filters.page === 0 || updating} onClick={() => setFilters((current) => ({ ...current, page: current.page - 1 }))}>Previous</Button>
            <Typography sx={{ pt: 0.7 }}>{showError ? 'Page unavailable' : `Page ${(result.data?.number ?? filters.page) + 1} of ${Math.max(1, result.data?.totalPages ?? 0)}`}</Typography>
            <Button disabled={showError || updating || filters.page + 1 >= (result.data?.totalPages ?? 0)} onClick={() => setFilters((current) => ({ ...current, page: current.page + 1 }))}>Next</Button>
          </Stack>
        </Card>

        {rehearsal && (selectedUser ? <UserDetails user={selectedUser} /> : (
          <Card variant="outlined" sx={{ p: 3 }}>
            <Typography variant="h6" fontWeight={700}>User details</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Select a user to see their details.</Typography>
          </Card>
        ))}
      </Box>
    </Box>
  );
}
