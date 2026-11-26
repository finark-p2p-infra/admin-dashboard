import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ColorModeProvider } from '../shared/theme/ColorModeContext';
import { SampleUsersProvider } from '../features/users-wallets/data/SampleUsersContext';

const queryClient = new QueryClient();

export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ColorModeProvider>
        <SampleUsersProvider>{children}</SampleUsersProvider>
      </ColorModeProvider>
    </QueryClientProvider>
  );
}
