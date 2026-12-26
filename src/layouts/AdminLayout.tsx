import { useState, type ReactNode } from 'react';
import {
  ChevronLeftRounded, ChevronRightRounded, CompareArrowsRounded, DarkModeOutlined, LightModeOutlined, MenuRounded,
} from '@mui/icons-material';
import {
  AppBar, Box, Chip, Divider, Drawer, IconButton, Stack, Switch, Toolbar, Tooltip, Typography, useMediaQuery, useTheme,
} from '@mui/material';
import { useColorMode } from '../shared/theme/ColorModeContext';

const drawerWidth = 248;

interface AdminLayoutProps {
  navigation: (controls: { compact: boolean; close: () => void; expand: () => void }) => ReactNode;
  account: ReactNode;
  children: ReactNode;
  environment?: string;
}

/** Share dashboard chrome across entries. Each entry supplies only its own destinations and account controls. */
export default function AdminLayout({ navigation, account, children, environment }: AdminLayoutProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const theme = useTheme();
  const desktop = useMediaQuery(theme.breakpoints.up('md'));
  const compact = desktop && collapsed;
  const { mode, toggleColorMode } = useColorMode();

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
        {navigation({ compact, close: () => setMenuOpen(false), expand: () => setCollapsed(false) })}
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
            <Chip label={environment || 'Local services'} size="small" sx={{ display: { xs: environment ? 'inline-flex' : 'none', sm: 'inline-flex' },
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
            {account}
          </Toolbar>
        </AppBar>
        <Box component="main" sx={{ width: '100%', maxWidth: 1600, mx: 'auto', p: { xs: 2, sm: 3, lg: 4 } }}>
          {children}
        </Box>
      </Box>
    </Box>
  );
}
