import { useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import {
  AccountBalanceWalletOutlined,
  ArrowDownwardRounded,
  ArrowOutwardRounded,
  CompareArrowsRounded,
  DashboardOutlined,
  LocalOfferOutlined,
  MenuRounded,
  PercentRounded,
  SwapHorizRounded,
} from '@mui/icons-material';
import {
  AppBar,
  Avatar,
  Box,
  Chip,
  Divider,
  Drawer,
  IconButton,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Stack,
  Toolbar,
  Typography,
} from '@mui/material';

const drawerWidth = 248;
const navigation = [
  { label: 'Overview', path: '/overview', icon: <DashboardOutlined /> },
  { label: 'Deposits', path: '/deposits', icon: <ArrowDownwardRounded /> },
  { label: 'Transfers', path: '/transfers', icon: <ArrowOutwardRounded /> },
  { label: 'Transactions', path: '/transactions', icon: <SwapHorizRounded /> },
  { label: 'Offers', path: '/offers', icon: <LocalOfferOutlined /> },
  { label: 'Fees', path: '/fees', icon: <PercentRounded /> },
  { label: 'Users & wallets', path: '/users-wallets', icon: <AccountBalanceWalletOutlined /> },
];

export default function AdminLayout() {
  const [menuOpen, setMenuOpen] = useState(false);

  const sidebar = (
    <Box sx={{ height: '100%', display: 'flex', flexDirection: 'column', bgcolor: '#101a39', color: '#fff' }}>
      <Stack direction="row" spacing={1.5} alignItems="center" sx={{ px: 3, pt: 3.4, pb: 3.6 }}>
        <Box sx={{ width: 38, height: 38, borderRadius: '11px', bgcolor: '#625fea', display: 'grid', placeItems: 'center' }}>
          <CompareArrowsRounded fontSize="small" />
        </Box>
        <Box>
          <Typography sx={{ fontWeight: 750, fontSize: 18, lineHeight: 1.15, letterSpacing: '-0.03em' }}>P2P Ops</Typography>
          <Typography sx={{ color: '#a1abc5', fontSize: 11, mt: 0.5 }}>Admin workspace</Typography>
        </Box>
      </Stack>
      <Divider sx={{ borderColor: 'rgba(255,255,255,0.08)', mx: 2 }} />
      <Typography sx={{ px: 3, pt: 3, pb: 1, color: '#8793b0', fontSize: 10, fontWeight: 700, letterSpacing: '0.12em' }}>
        WORKSPACE
      </Typography>
      <Box component="nav" aria-label="Main navigation" sx={{ px: 1.5 }}>
        <List disablePadding>
          {navigation.map((item) => (
            <ListItemButton
              key={item.path}
              component={NavLink}
              to={item.path}
              onClick={() => setMenuOpen(false)}
              sx={{
                borderRadius: 2,
                color: '#bdc7dc',
                minHeight: 46,
                mb: 0.4,
                '& .MuiListItemIcon-root': { minWidth: 38, color: 'inherit' },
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
              <ListItemText primary={item.label} />
            </ListItemButton>
          ))}
        </List>
      </Box>
      <Box sx={{ mt: 'auto', px: 3, pb: 3 }}>
        <Divider sx={{ mb: 2, borderColor: 'rgba(255,255,255,0.08)' }} />
        <Typography sx={{ fontSize: 11, color: '#8793b0' }}>P2P Operations</Typography>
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
          width: drawerWidth,
          flexShrink: 0,
          '& .MuiDrawer-paper': { width: drawerWidth, boxSizing: 'border-box', border: 0 },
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
        <AppBar position="sticky" elevation={0} color="inherit" sx={{ bgcolor: '#fff', borderBottom: '1px solid', borderColor: 'divider' }}>
          <Toolbar sx={{ minHeight: { xs: 64, md: 72 }, px: { xs: 2, sm: 3, lg: 4 } }}>
            <IconButton aria-label="Open navigation" onClick={() => setMenuOpen(true)} sx={{ display: { md: 'none' }, mr: 1 }}>
              <MenuRounded />
            </IconButton>
            <Typography variant="body2" sx={{ color: 'text.secondary', fontWeight: 600, display: { xs: 'none', sm: 'block' } }}>
              Admin dashboard
            </Typography>
            <Box sx={{ flexGrow: 1 }} />
            <Chip label="Sample data" size="small" sx={{ bgcolor: '#eeedff', color: '#4a46c7', fontWeight: 700, fontSize: 11 }} />
            <Divider orientation="vertical" flexItem sx={{ mx: { xs: 1.5, sm: 2.5 }, my: 2 }} />
            <Stack direction="row" spacing={1.2} alignItems="center">
              <Avatar sx={{ width: 34, height: 34, bgcolor: '#e7eaff', color: '#3d3ab7', fontSize: 12, fontWeight: 700 }}>AD</Avatar>
              <Box sx={{ display: { xs: 'none', sm: 'block' } }}>
                <Typography sx={{ fontSize: 12.5, fontWeight: 700, lineHeight: 1.2 }}>Admin</Typography>
                <Typography sx={{ fontSize: 11, color: 'text.secondary', mt: 0.25 }}>Operations</Typography>
              </Box>
            </Stack>
          </Toolbar>
        </AppBar>
        <Box component="main" sx={{ width: '100%', maxWidth: 1600, mx: 'auto', p: { xs: 2, sm: 3, lg: 4 } }}>
          <Outlet />
        </Box>
      </Box>
    </Box>
  );
}
