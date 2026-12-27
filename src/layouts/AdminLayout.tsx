import { useEffect, useId, useState, type ReactNode } from 'react';
import { fullAmountLabel } from '../shared/fullAmount';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import {
  AccountBalanceWalletOutlined,
  ArrowDownwardRounded,
  ArrowOutwardRounded,
  CompareArrowsRounded,
  DashboardOutlined,
  ExpandLessRounded,
  ExpandMoreRounded,
  LocalOfferOutlined,
  MenuRounded,
  DarkModeOutlined,
  LightModeOutlined,
  ChevronLeftRounded,
  ChevronRightRounded,
  PercentRounded,
  SwapHorizRounded,
} from '@mui/icons-material';
import {
  AppBar,
  Avatar,
  Box,
  Chip,
  Collapse,
  Divider,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Stack,
  Switch,
  Toolbar,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useColorMode } from '../shared/theme/ColorModeContext';

const drawerWidth = 248;
const rehearsalNavigation = [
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

interface LayoutProps {
  navigation?: { path: string; label: string; icon: ReactNode }[];
  accountMenu?: ReactNode;
  rehearsal?: boolean;
}

/** Use the same drawer, theme and header for the approved pages and the isolated development rehearsal. */
export default function AdminLayout({ navigation = [], accountMenu, rehearsal = false }: LayoutProps) {
  const local = import.meta.env.DEV && rehearsal;
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const theme = useTheme();
  const desktop = useMediaQuery(theme.breakpoints.up('md'));
  const compact = desktop && collapsed;
  const { mode, toggleColorMode } = useColorMode();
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

  /** Toggle one navigation group while closing any other expanded group. */
  function toggleGroup(group: 'users' | 'offers' | 'fees' | 'transactions' | 'deposits') {
    if (compact) { setCollapsed(false); setOpenGroup(group); return; }
    setOpenGroup((current) => current === group ? null : group);
  }

  const sidebar = (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', bgcolor: '#101a39', color: '#fff' }}>
      <Stack direction="row" spacing={1} alignItems="center" sx={{ px: compact ? 1.5 : 2, pt: 3.4, pb: 3.6, justifyContent: compact ? 'center' : undefined }}>
        {!compact && <Box sx={{ width: 38, height: 38, flexShrink: 0, borderRadius: '11px', bgcolor: '#625fea', display: 'grid', placeItems: 'center' }}>
          <CompareArrowsRounded fontSize="small" />
        </Box>}
        {!compact && <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 750, fontSize: 18, lineHeight: 1.15, letterSpacing: '-0.03em' }}>P2P Ops</Typography>
          <Typography sx={{ color: '#a1abc5', fontSize: 11, mt: 0.5 }}>Admin workspace</Typography>
        </Box>}
        <Tooltip title={compact ? 'Expand navigation' : 'Collapse navigation'}><IconButton
          aria-label={compact ? 'Expand navigation' : 'Collapse navigation'} onClick={() => setCollapsed(value => !value)}
          sx={{ display: { xs: 'none', md: 'inline-flex' }, color: '#bdc7dc' }}>
          {compact ? <ChevronRightRounded /> : <ChevronLeftRounded />}
        </IconButton></Tooltip>
      </Stack>
      <Divider sx={{ borderColor: 'rgba(255,255,255,0.08)', mx: 2 }} />
      {!compact && <Typography sx={{ px: 3, pt: 3, pb: 1, color: '#8793b0', fontSize: 10, fontWeight: 700, letterSpacing: '0.12em' }}>
        WORKSPACE
      </Typography>}
      <Box component="nav" aria-label="Main navigation" sx={{ px: 1.5, pt: compact ? 3 : 0, flex: '1 1 auto', minHeight: 0, overflowY: 'auto' }}>
        <List disablePadding>
          {(local ? rehearsalNavigation : navigation).map((item) => local && item.path === '/deposits' ? (
            <NavigationGroup key={item.path} label="Deposits" icon={item.icon} compact={compact} active={depositsActive} open={openGroup === 'deposits'}
              onToggle={() => toggleGroup('deposits')} onNavigate={() => { setOpenGroup('deposits'); setMenuOpen(false); }}
              items={[{ label: 'Deposits', path: '/deposits', selected: pathname === '/deposits' },
                { label: 'Create Deposit', path: '/deposits/new', selected: pathname === '/deposits/new' }]} />
          ) : local && item.path === '/transactions' ? (
            <NavigationGroup key={item.path} label="Transactions" icon={item.icon} compact={compact} active={transactionsActive} open={openGroup === 'transactions'}
              onToggle={() => toggleGroup('transactions')} onNavigate={() => { setOpenGroup('transactions'); setMenuOpen(false); }}
              items={[{ label: 'Transactions', path: '/transactions', selected: pathname === '/transactions' },
                { label: 'Exchanges', path: '/transactions/exchanges', selected: pathname === '/transactions/exchanges' },
                { label: 'Needs Review', path: '/transactions/review', selected: pathname === '/transactions/review' }]} />
          ) : local && item.path === '/offers' ? (
            <NavigationGroup
              key={item.path} label="Offers" icon={item.icon} compact={compact} active={offersActive} open={openGroup === 'offers'}
              onToggle={() => toggleGroup('offers')} onNavigate={() => { setOpenGroup('offers'); setMenuOpen(false); }}
              items={[
                { label: 'Offers', path: '/offers', selected: offersActive && !createOfferActive && !discoverOfferActive },
                { label: 'Create Offers', path: '/offers/new', selected: createOfferActive },
                { label: 'Find offers', path: '/offers/discover', selected: discoverOfferActive },
              ]}
            />
          ) : local && item.path === '/fees' ? (
            <NavigationGroup
              key={item.path} label="Fees" icon={item.icon} compact={compact} active={feesActive} open={openGroup === 'fees'}
              onToggle={() => toggleGroup('fees')} onNavigate={() => { setOpenGroup('fees'); setMenuOpen(false); }}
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
              onClick={() => { setOpenGroup(null); setMenuOpen(false); }}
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
          {local && <NavigationGroup
            label="Users & wallets" icon={<AccountBalanceWalletOutlined />} compact={compact} active={usersActive} open={openGroup === 'users'}
            onToggle={() => toggleGroup('users')} onNavigate={() => { setOpenGroup('users'); setMenuOpen(false); }}
            items={[
              { label: 'Users', path: '/users-wallets', selected: usersActive && !createActive },
              { label: 'Create User', path: '/users-wallets/new', selected: createActive },
            ]}
          />}
        </List>
      </Box>
      <Box sx={{ flexShrink: 0, px: 3, pb: 3 }}>
        <Divider sx={{ mb: 2, borderColor: 'rgba(255,255,255,0.08)' }} />
        {!compact && <Typography sx={{ fontSize: 11, color: '#8793b0' }}>P2P Operations</Typography>}
      </Box>
    </Box>
  );

  return (
    <Box sx={{ display: 'flex', minHeight: '100vh' }}>
      <Drawer
        variant="permanent"
        open
        sx={{
          display: { xs: 'none', md: 'block' },
          width: compact ? 72 : drawerWidth,
          flexShrink: 0,
          '& .MuiDrawer-paper': { width: compact ? 72 : drawerWidth, boxSizing: 'border-box', border: 0 },
        }}
      >
        {sidebar}
      </Drawer>
      <Drawer
        variant="temporary"
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        ModalProps={{ keepMounted: true }}
        sx={{ display: { xs: 'block', md: 'none' }, '& .MuiDrawer-paper': { width: drawerWidth } }}
      >
        {sidebar}
      </Drawer>
      <Box sx={{ display: 'flex', flexDirection: 'column', minWidth: 0, flexGrow: 1 }}>
        <AppBar position="sticky" elevation={0} color="inherit" sx={{ bgcolor: 'background.paper', borderBottom: '1px solid', borderColor: 'divider' }}>
          <Toolbar sx={{ minHeight: { xs: 64, md: 72 }, px: { xs: 2, sm: 3, lg: 4 } }}>
            <IconButton aria-label="Open navigation" onClick={() => setMenuOpen(true)} sx={{ display: { md: 'none' }, mr: 1 }}>
              <MenuRounded />
            </IconButton>
            <Typography variant="body2" sx={{ color: 'text.secondary', fontWeight: 600, display: { xs: 'none', sm: 'block' } }}>
              Admin dashboard
            </Typography>
            <Box sx={{ flexGrow: 1 }} />
            <Chip label={fullAmountLabel || 'Local services'} size="small" sx={{ display: { xs: fullAmountLabel ? 'inline-flex' : 'none', sm: 'inline-flex' },
              bgcolor: mode === 'dark' ? '#29274f' : '#eeedff', color: mode === 'dark' ? '#c4c1ff' : '#4a46c7', fontWeight: 700, fontSize: 11 }} />
            <Box sx={{ display: 'flex', alignItems: 'center', ml: { xs: 0, sm: 2 } }}>
              <LightModeOutlined aria-hidden="true" sx={{ fontSize: 19, color: mode === 'light' ? 'primary.main' : 'text.secondary' }} />
              <Tooltip title={mode === 'light' ? 'Switch to dark theme' : 'Switch to light theme'}>
                <Switch
                  size="small"
                  checked={mode === 'dark'}
                  onChange={toggleColorMode}
                  slotProps={{ input: { 'aria-label': 'Dark theme' } }}
                />
              </Tooltip>
              <DarkModeOutlined aria-hidden="true" sx={{ fontSize: 18, color: mode === 'dark' ? 'primary.main' : 'text.secondary' }} />
            </Box>
            <Divider orientation="vertical" flexItem sx={{ mx: { xs: 1, sm: 2.5 }, my: 2 }} />
            {local ? <Stack direction="row" spacing={1.2} alignItems="center">
              <Avatar sx={{ width: 34, height: 34, bgcolor: mode === 'dark' ? '#34325f' : '#e7eaff', color: mode === 'dark' ? '#d4d2ff' : '#3d3ab7', fontSize: 12, fontWeight: 700 }}>AD</Avatar>
              <Box sx={{ display: { xs: 'none', sm: 'block' } }}>
                <Typography sx={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.2 }}>Admin</Typography>
                <Typography sx={{ fontSize: 11, color: 'text.secondary', mt: 0.25 }}>Operations</Typography>
              </Box>
            </Stack> : accountMenu}
          </Toolbar>
        </AppBar>
        <Box component="main" sx={{ width: '100%', maxWidth: 1600, mx: 'auto', p: { xs: 2, sm: 3, lg: 4 } }}>
          <Outlet />
        </Box>
      </Box>
    </Box>
  );
}
