import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ExpandMoreRounded, KeyOutlined, LogoutRounded, PersonOutlineRounded, ShieldOutlined,
} from '@mui/icons-material';
import {
  Avatar, Box, ButtonBase, Chip, Divider, ListItemIcon, Menu, MenuItem, Paper, Stack, Typography,
} from '@mui/material';
import type { AdminSession } from './sessionApi';

/** Display the current administrator's initial without deriving a personal name from the email. */
function AccountAvatar({ email, size = 34 }: { email: string; size?: number }) {
  return (
    <Avatar sx={{ bgcolor: 'primary.main', color: 'primary.contrastText', width: size, height: size,
      fontSize: size * 0.42, fontWeight: 700 }}>
      {email[0].toUpperCase()}
    </Avatar>
  );
}

/** Accessible header menu. Leave logout coordination and the CSRF value with the session boundary. */
export function AccountMenu({ email, signOut }: { email: string; signOut: () => void }) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const menuId = useId();
  return (
    <>
      <ButtonBase aria-label="Account menu" aria-haspopup="menu" aria-expanded={Boolean(anchor)}
        aria-controls={anchor ? menuId : undefined} onClick={event => setAnchor(event.currentTarget)}
        sx={{ gap: 1, borderRadius: 1, p: 0.5, textAlign: 'left', '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main' } }}>
        <AccountAvatar email={email} />
        <Box sx={{ display: { xs: 'none', md: 'block' }, maxWidth: 220 }}>
          <Typography noWrap sx={{ fontSize: 13, fontWeight: 700 }}>{email}</Typography>
          <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>Administrator</Typography>
        </Box>
        <ExpandMoreRounded fontSize="small" />
      </ButtonBase>
      <Menu id={menuId} anchorEl={anchor} open={Boolean(anchor)} onClose={() => setAnchor(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        slotProps={{ list: { 'aria-label': 'Account actions' }, paper: { sx: { minWidth: 200, mt: 1 } } }}>
        <MenuItem component={Link} to="/account" onClick={() => setAnchor(null)}>
          <ListItemIcon><PersonOutlineRounded fontSize="small" /></ListItemIcon>My account
        </MenuItem>
        <Divider />
        <MenuItem onClick={signOut}>
          <ListItemIcon><LogoutRounded fontSize="small" /></ListItemIcon>Sign out
        </MenuItem>
      </Menu>
    </>
  );
}

/** Show verified role assignments separately from the permissions in the current business grant. */
export function MyAccount({ session }: { session: AdminSession }) {
  const { account, roles, permissions } = session;
  return (
    <Stack spacing={3} sx={{ maxWidth: 960 }}>
      <Typography variant="h4" component="h1">My account</Typography>
      <Paper component="section" aria-label="Account details" variant="outlined" sx={{ borderRadius: 2 }}>
        <Stack direction="row" spacing={2} alignItems="center" sx={{ p: { xs: 2, sm: 3 } }}>
          <AccountAvatar email={account.email} size={52} />
          <Box sx={{ minWidth: 0 }}>
            <Typography sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{account.email}</Typography>
            <Typography variant="body2" color="text.secondary">Administrator</Typography>
          </Box>
        </Stack>
        <Divider />
        <Stack spacing={0.5} sx={{ px: { xs: 2, sm: 3 }, py: 2 }}>
          <Typography variant="body2" color="text.secondary">Account ID</Typography>
          <Typography sx={{ fontFamily: 'monospace', fontSize: 13, overflowWrap: 'anywhere' }}>{account.id}</Typography>
        </Stack>
      </Paper>
      <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', md: 'repeat(2, minmax(0, 1fr))' } }}>
        <Paper component="section" variant="outlined" sx={{ p: { xs: 2, sm: 3 }, borderRadius: 2 }}>
          <Stack direction="row" alignItems="center" spacing={1} mb={2}>
            <ShieldOutlined color="primary" />
            <Typography component="h2" variant="h6">Roles</Typography>
          </Stack>
          <Stack direction="row" useFlexGap gap={1} flexWrap="wrap">
            {roles.map(role => <Chip label={role} key={role} size="small" />)}
            {!roles.length && <Typography variant="body2" color="text.secondary">No roles assigned.</Typography>}
          </Stack>
        </Paper>
        <Paper component="section" variant="outlined" sx={{ p: { xs: 2, sm: 3 }, borderRadius: 2 }}>
          <Stack direction="row" alignItems="center" spacing={1} mb={2}>
            <KeyOutlined color="primary" />
            <Typography component="h2" variant="h6">Permissions</Typography>
          </Stack>
          {permissions.map(permission => (
            <Typography key={permission} sx={{ fontSize: 14, fontFamily: 'monospace', overflowWrap: 'anywhere' }}>
              {permission}
            </Typography>
          ))}
          <Typography variant="body2" color="text.secondary" mt={permissions.length ? 1 : 0}>
            {permissions.length ? 'Available pages appear in the navigation menu.' : 'Your access is limited to this account.'}
          </Typography>
        </Paper>
      </Box>
    </Stack>
  );
}
