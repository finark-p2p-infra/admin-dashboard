import { createRoot } from 'react-dom/client';
import AccountEntry from '../src/features/account/AccountEntry';
import { ColorModeProvider } from '../src/shared/theme/ColorModeContext';

createRoot(document.getElementById('root')!).render(
  <ColorModeProvider>
    <AccountEntry />
  </ColorModeProvider>,
);
