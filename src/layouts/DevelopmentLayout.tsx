import { useEffect, useId, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  AccountBalanceWalletOutlined, ArrowDownwardRounded, ArrowOutwardRounded, DashboardOutlined, ExpandLessRounded,
  ExpandMoreRounded, LocalOfferOutlined, PercentRounded, SwapHorizRounded,
} from '@mui/icons-material';
import { Avatar, Box, Collapse, List, ListItemButton, ListItemIcon, ListItemText, Stack, Typography } from '@mui/material';
import { fullAmountLabel } from '../shared/fullAmount';
import { useColorMode } from '../shared/theme/ColorModeContext';
import AdminLayout from './AdminLayout';

const navigation = [
  { label: 'Overview', path: '/overview', icon: <DashboardOutlined /> },
  { label: 'Deposits', path: '/deposits', icon: <ArrowDownwardRounded /> },
  { label: 'Transfers', path: '/transfers', icon: <ArrowOutwardRounded /> },
  { label: 'Transactions', path: '/transactions', icon: <SwapHorizRounded /> },
  { label: 'Offers', path: '/offers', icon: <LocalOfferOutlined /> },
  { label: 'Fees', path: '/fees', icon: <PercentRounded /> },
];

interface NavigationGroupProps {
  label: string;
  icon: ReactNode;
  active: boolean;
  open: boolean;
  compact: boolean;
  onToggle: () => void;
  onNavigate: () => void;
  items: { label: string; path: string; selected: boolean }[];
}

/** Render an expandable navigation group and its connected submenu links. */
function NavigationGroup({ label, icon, active, open, compact, onToggle, onNavigate, items }: NavigationGroupProps) {
  const submenuId = useId();
  return (
    <>
      <ListItemButton
        component="button"
        type="button"
        aria-label={label}
        title={compact ? label : undefined}
        aria-expanded={open && !compact}
        aria-controls={open && !compact ? submenuId : undefined}
        onClick={onToggle}
        sx={{
          width: '100%', border: 0, borderRadius: 2, minHeight: 46, mb: 0.4,
          color: active ? '#fff' : '#bdc7dc',
          bgcolor: active ? 'rgba(69,65,209,0.65)' : 'transparent',
          justifyContent: compact ? 'center' : undefined,
          px: compact ? 0 : 2,
          '& .MuiListItemIcon-root': { minWidth: compact ? 0 : 38, color: 'inherit' },
          '& .MuiSvgIcon-root': { fontSize: 20 },
          '& .MuiListItemText-primary': { fontSize: 13.5, fontWeight: active ? 650 : 500 },
          '&:hover': { bgcolor: active ? '#4541d1' : 'rgba(255,255,255,0.07)' },
        }}
      >
        <ListItemIcon>{icon}</ListItemIcon>
        {!compact && <ListItemText primary={label} />}
        {!compact && (open ? <ExpandLessRounded aria-hidden="true" /> : <ExpandMoreRounded aria-hidden="true" />)}
      </ListItemButton>
      <Collapse in={open && !compact} timeout="auto" unmountOnExit>
        <List id={submenuId} disablePadding sx={{
          display: 'flex', flexDirection: 'column', gap: 0.75, pt: 0.5, pb: 0.5, position: 'relative',
          // The connector ends at the final submenu item and sits behind each marker.
          '&::before': { content: '""', position: 'absolute', left: 25, top: 0, bottom: 22,
            width: '1px', bgcolor: 'rgba(189,199,220,0.35)' },
        }}>
          {items.map((item) => (
            <ListItemButton
              key={item.path}
              component={Link}
              to={item.path}
              selected={item.selected}
              aria-current={item.selected ? 'page' : undefined}
              onClick={onNavigate}
              sx={{
                position: 'relative', ml: 0.5, pl: 5.75, py: 0.75, borderRadius: 2, color: '#bdc7dc',
                '& .MuiListItemText-primary': { fontSize: 13, fontWeight: 500 },
                '&::before': { content: '""', position: 'absolute', left: 18, top: '50%',
                  transform: 'translateY(-50%)', width: 7, height: 7, boxSizing: 'border-box',
                  borderRadius: '50%', border: '1px solid #bdc7dc', bgcolor: '#101a39' },
                '&:hover': { bgcolor: 'rgba(255,255,255,0.07)' },
                '&.Mui-selected, &.Mui-selected:hover': {
                  bgcolor: 'rgba(92,88,206,0.48)', color: '#fff',
                  '& .MuiListItemText-primary': { fontWeight: 650 },
                  '&::before': { borderColor: '#fff', bgcolor: '#fff' },
                },
              }}
            >
              <ListItemText primary={item.label} />
            </ListItemButton>
          ))}
        </List>
      </Collapse>
    </>
  );
}

/** Keep the existing development tools and their proxy-only navigation out of the authenticated entry. */
export default function DevelopmentLayout() {
  const { mode } = useColorMode();
  const { pathname } = useLocation();
  const depositsActive = pathname === '/deposits' || pathname.startsWith('/deposits/');
  const transactionsActive = pathname === '/transactions' || pathname.startsWith('/transactions/');
  const usersActive = pathname === '/users-wallets' || pathname.startsWith('/users-wallets/');
  const createActive = pathname === '/users-wallets/new';
  const offersActive = pathname === '/offers' || pathname.startsWith('/offers/');
  const createOfferActive = pathname === '/offers/new';
  const discoverOfferActive = pathname === '/offers/discover';
  const feesActive = pathname === '/fees' || pathname.startsWith('/fees/');
  const [openGroup, setOpenGroup] = useState<'users' | 'offers' | 'fees' | 'transactions' | 'deposits' | null>(
    usersActive ? 'users' : offersActive ? 'offers' : feesActive ? 'fees' : transactionsActive ? 'transactions' : depositsActive ? 'deposits' : null,
  );

  // Keep navigation in sync with direct links and browser history as well as sidebar clicks.
  useEffect(() => {
    setOpenGroup(usersActive ? 'users' : offersActive ? 'offers' : feesActive ? 'fees' : transactionsActive ? 'transactions' : depositsActive ? 'deposits' : null);
  }, [pathname, usersActive, offersActive, feesActive, transactionsActive, depositsActive]);

  return (
    <AdminLayout
      environment={fullAmountLabel}
      account={
        <Stack direction="row" spacing={1.2} alignItems="center">
          <Avatar sx={{ width: 34, height: 34, bgcolor: mode === 'dark' ? '#34325f' : '#e7eaff', color: mode === 'dark' ? '#d4d2ff' : '#3d3ab7', fontSize: 12, fontWeight: 700 }}>AD</Avatar>
          <Box sx={{ display: { xs: 'none', sm: 'block' } }}>
            <Typography sx={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.2 }}>Admin</Typography>
            <Typography sx={{ fontSize: 11, color: 'text.secondary', mt: 0.25 }}>Operations</Typography>
          </Box>
        </Stack>
      }
      navigation={({ compact, close, expand }) => {
        /** Toggle one navigation group while closing any other expanded group. */
        function toggleGroup(group: 'users' | 'offers' | 'fees' | 'transactions' | 'deposits') {
          if (compact) { expand(); setOpenGroup(group); return; }
          setOpenGroup((current) => current === group ? null : group);
        }

        return (
          <List disablePadding>
            {navigation.map((item) => item.path === '/deposits' ? (
              <NavigationGroup key={item.path} label="Deposits" icon={item.icon} compact={compact} active={depositsActive} open={openGroup === 'deposits'}
                onToggle={() => toggleGroup('deposits')} onNavigate={() => { setOpenGroup('deposits'); close(); }}
                items={[{ label: 'Deposits', path: '/deposits', selected: pathname === '/deposits' },
                  { label: 'Create Deposit', path: '/deposits/new', selected: pathname === '/deposits/new' }]} />
            ) : item.path === '/transactions' ? (
              <NavigationGroup key={item.path} label="Transactions" icon={item.icon} compact={compact} active={transactionsActive} open={openGroup === 'transactions'}
                onToggle={() => toggleGroup('transactions')} onNavigate={() => { setOpenGroup('transactions'); close(); }}
                items={[{ label: 'Transactions', path: '/transactions', selected: pathname === '/transactions' },
                  { label: 'Exchanges', path: '/transactions/exchanges', selected: pathname === '/transactions/exchanges' },
                  { label: 'Needs Review', path: '/transactions/review', selected: pathname === '/transactions/review' }]} />
            ) : item.path === '/offers' ? (
              <NavigationGroup
                key={item.path} label="Offers" icon={item.icon} compact={compact} active={offersActive} open={openGroup === 'offers'}
                onToggle={() => toggleGroup('offers')} onNavigate={() => { setOpenGroup('offers'); close(); }}
                items={[
                  { label: 'Offers', path: '/offers', selected: offersActive && !createOfferActive && !discoverOfferActive },
                  { label: 'Create Offers', path: '/offers/new', selected: createOfferActive },
                  { label: 'Find offers', path: '/offers/discover', selected: discoverOfferActive },
                ]}
              />
            ) : item.path === '/fees' ? (
              <NavigationGroup
                key={item.path} label="Fees" icon={item.icon} compact={compact} active={feesActive} open={openGroup === 'fees'}
                onToggle={() => toggleGroup('fees')} onNavigate={() => { setOpenGroup('fees'); close(); }}
                items={[
                  { label: 'Fee Settings', path: '/fees', selected: pathname === '/fees' },
                  { label: 'Create Fee', path: '/fees/new', selected: pathname === '/fees/new' },
                  { label: 'Calculation History', path: '/fees/history', selected: pathname === '/fees/history' },
                  { label: 'Revenue', path: '/fees/revenue', selected: pathname === '/fees/revenue' },
                ]}
              />
            ) : (
              <ListItemButton
                key={item.path}
                component={NavLink}
                to={item.path}
                aria-label={item.label}
                title={compact ? item.label : undefined}
                onClick={() => { setOpenGroup(null); close(); }}
                sx={{
                  borderRadius: 2,
                  color: '#bdc7dc',
                  minHeight: 46,
                  mb: 0.4,
                  justifyContent: compact ? 'center' : undefined,
                  px: compact ? 0 : 2,
                  '& .MuiListItemIcon-root': { minWidth: compact ? 0 : 38, color: 'inherit' },
                  '& .MuiSvgIcon-root': { fontSize: 20 },
                  '& .MuiListItemText-primary': { fontSize: 13.5, fontWeight: 500 },
                  '&:hover': { bgcolor: 'rgba(255,255,255,0.07)' },
                  '&.active': {
                    bgcolor: '#4541d1',
                    color: '#fff',
                    '& .MuiListItemText-primary': { fontWeight: 650 },
                  },
                }}
              >
                <ListItemIcon>{item.icon}</ListItemIcon>
                {!compact && <ListItemText primary={item.label} />}
              </ListItemButton>
            ))}
            <NavigationGroup
              label="Users & wallets" icon={<AccountBalanceWalletOutlined />} compact={compact} active={usersActive} open={openGroup === 'users'}
              onToggle={() => toggleGroup('users')} onNavigate={() => { setOpenGroup('users'); close(); }}
              items={[
                { label: 'Users', path: '/users-wallets', selected: usersActive && !createActive },
                { label: 'Create User', path: '/users-wallets/new', selected: createActive },
              ]}
            />
          </List>
        );
      }}
    >
      <Outlet />
    </AdminLayout>
  );
}
