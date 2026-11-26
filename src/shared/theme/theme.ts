import { createTheme } from '@mui/material/styles';
import type { PaletteMode } from '@mui/material';

/** Shared design tokens for both dashboard themes. */
export function createAppTheme(mode: PaletteMode) {
  const dark = mode === 'dark';
  return createTheme({
  palette: {
    mode,
    primary: dark
      ? { main: '#a5a3ff', dark: '#7977f0', light: '#d0d0ff' }
      : { main: '#4541d1', dark: '#302db0', light: '#ecebff' },
    ...(dark && { success: { main: '#58d1a3' }, warning: { main: '#f6bd77' } }),
    background: dark
      ? { default: '#101522', paper: '#1c2434' }
      : { default: '#f7f8fc', paper: '#ffffff' },
    text: dark
      ? { primary: '#ecf0fa', secondary: '#aab6cb' }
      : { primary: '#17213d', secondary: '#68738a' },
    divider: dark ? '#394358' : '#e7eaf2',
  },
  typography: {
    fontFamily: 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    h4: { fontWeight: 700, fontSize: '1.75rem', letterSpacing: '-0.035em' },
    h5: { fontWeight: 700, letterSpacing: '-0.025em' },
    h6: { fontWeight: 700, letterSpacing: '-0.015em' },
    button: { fontWeight: 600, textTransform: 'none' },
    body2: { lineHeight: 1.6 },
  },
  shape: { borderRadius: 10 },
  components: {
    MuiButton: { defaultProps: { disableElevation: true } },
    MuiPaper: { styleOverrides: { root: { backgroundImage: 'none' } } },
  },
  });
}
