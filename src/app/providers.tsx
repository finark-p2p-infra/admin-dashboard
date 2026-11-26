import type { ReactNode } from 'react';
import { CssBaseline, ThemeProvider } from '@mui/material';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { theme } from '../shared/theme/theme';
import { SampleUsersProvider } from '../features/users-wallets/data/SampleUsersContext';

const queryClient = new QueryClient();

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <SampleUsersProvider>{children}</SampleUsersProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
