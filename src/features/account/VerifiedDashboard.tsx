import { useEffect, useRef, useState } from 'react';
import { AccountCircleOutlined, DashboardOutlined, LogoutRounded, ShieldOutlined, VerifiedUserOutlined } from '@mui/icons-material';
import { Box, Button, Chip, List, ListItemButton, ListItemIcon, ListItemText, Paper, Stack, Typography } from '@mui/material';
import AdminLayout from '../../layouts/AdminLayout';

/** Render only verified labels. Labels never create navigation or grant business actions. */
function AssignedRoles({ roles }: { roles: readonly string[] }) {
  return (
    <Stack spacing={1.25}>
      <Typography component="h2" variant="subtitle2" fontWeight={650} id="assigned-roles">Assigned roles</Typography>
      {roles.length ? (
        <Stack component="ul" role="list" aria-labelledby="assigned-roles" spacing={1}
          sx={{ listStyle: 'none', m: 0, p: 0 }}>
          {roles.map(role => (
            <Stack key={role} component="li" direction="row" alignItems="center" spacing={1.5}
              sx={{ border: 1, borderColor: 'divider', bgcolor: 'background.default', borderRadius: 1.2, p: 1.6 }}>
              <ShieldOutlined color="primary" fontSize="small" />
              <Typography variant="body2" fontWeight={600} sx={{ overflowWrap: 'anywhere', minWidth: 0 }}>{role}</Typography>
            </Stack>
          ))}
        </Stack>
      ) : <Typography variant="body2" color="text.secondary">No roles assigned</Typography>}
    </Stack>
  );
}

const destinations = [
  { title: 'Overview', icon: DashboardOutlined },
  { title: 'My account', icon: AccountCircleOutlined },
] as const;

type Destination = typeof destinations[number]['title'];

interface VerifiedDashboardProps {
  roles: readonly string[];
  expiresAt: number;
  onSignOut: () => void;
}

/**
 * Render the real dashboard layout for one verified session. The local route catalogue
 * enables no business reads, so neither the development router nor its query cache mounts here.
 */
export default function VerifiedDashboard({ roles, expiresAt, onSignOut }: VerifiedDashboardProps) {
  const [section, setSection] = useState<Destination>('Overview');
  const heading = useRef<HTMLHeadingElement>(null);
  const overview = section === 'Overview';
  const deadline = new Date(expiresAt);

  useEffect(() => {
    document.title = section + ' | Finark';
    heading.current?.focus({ preventScroll: true });
  }, [section]);

  return (
    <AdminLayout
      environment="Local"
      account={
        <Button onClick={onSignOut} variant="outlined" startIcon={<LogoutRounded />}
          sx={{ minHeight: 40, whiteSpace: 'nowrap', '&:focus-visible': { outline: '3px solid', outlineOffset: 3 } }}>
          Sign out
        </Button>
      }
      navigation={({ compact, close }) => (
        <List disablePadding>
          {destinations.map(({ title, icon: Icon }) => (
            <ListItemButton
              key={title} component="button" type="button" aria-label={title}
              title={compact ? title : undefined} aria-current={section === title ? 'page' : undefined}
              selected={section === title} onClick={() => { close(); setSection(title); }}
              sx={{
                width: '100%', minHeight: 46, borderRadius: 2, mb: 0.5, color: '#bdc7dc',
                justifyContent: compact ? 'center' : undefined, px: compact ? 0 : 2,
                '&:hover': { bgcolor: 'rgba(255,255,255,0.07)' },
                '&.Mui-selected, &.Mui-selected:hover': { bgcolor: '#4541d1', color: '#fff' },
                '&:focus-visible': { outline: '2px solid #fff', outlineOffset: -3 },
              }}
            >
              <ListItemIcon sx={{ minWidth: compact ? 0 : 38, color: 'inherit' }}><Icon fontSize="small" /></ListItemIcon>
              {!compact && <ListItemText primary={title} sx={{ '& span': { fontSize: 13.5, fontWeight: 600 } }} />}
            </ListItemButton>
          ))}
        </List>
      )}
    >
      <Stack spacing={3} sx={{ maxWidth: 1120 }}>
        <Box>
          <Typography ref={heading} tabIndex={-1} variant="h4" component="h1" sx={{ outline: 'none' }}>
            {section}
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
            {overview ? 'Your access to the admin dashboard.' : 'Your assigned roles and current session.'}
          </Typography>
        </Box>
        <Box sx={{ display: 'grid', gap: 2.5, gridTemplateColumns: { xs: '1fr', md: 'minmax(0, 3fr) minmax(0, 2fr)' } }}>
          <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3 }, borderRadius: 2 }}>
            <Stack spacing={2.5}>
              <Stack direction="row" alignItems="center" spacing={1.25}>
                <AccountCircleOutlined color="primary" />
                <Typography component="h2" variant="h6">{overview ? 'My account' : 'Role assignments'}</Typography>
              </Stack>
              <AssignedRoles roles={roles} />
              {overview && <Button variant="text" sx={{ alignSelf: 'flex-start' }} onClick={() => setSection('My account')}>
                View account
              </Button>}
            </Stack>
          </Paper>
          <Paper variant="outlined" sx={{ p: { xs: 2.5, sm: 3 }, borderRadius: 2 }}>
            <Stack spacing={2.5}>
              <Stack direction="row" alignItems="center" spacing={1.25}>
                <VerifiedUserOutlined color="primary" />
                <Typography component="h2" variant="h6">{overview ? 'Business access' : 'Current session'}</Typography>
              </Stack>
              {overview ? (
                <Typography variant="body2" color="text.secondary">
                  No business sections are available for this session.
                </Typography>
              ) : (
                <>
                  <Chip label="Verified" color="success" variant="outlined" size="small" sx={{ alignSelf: 'flex-start' }} />
                  <Typography variant="body2" color="text.secondary">
                    Session ends by <time dateTime={deadline.toISOString()}>{deadline.toLocaleString()}</time>.
                  </Typography>
                </>
              )}
            </Stack>
          </Paper>
        </Box>
      </Stack>
    </AdminLayout>
  );
}
