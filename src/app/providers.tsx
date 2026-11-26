import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ColorModeProvider } from '../shared/theme/ColorModeContext';

const queryClient = new QueryClient();

/** Provide the shared query cache and color mode to the dashboard. */
export function AppProviders({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ColorModeProvider>
        {children}
      </ColorModeProvider>
    </QueryClientProvider>
  );
}
