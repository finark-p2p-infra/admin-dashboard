import { createRoot } from 'react-dom/client';
import { bindPageLogout } from '../src/features/account/api/logout';
import AccountEntry from '../src/features/account/AccountEntry';
import { ColorModeProvider } from '../src/shared/theme/ColorModeContext';

/** Capture the original page proof once, before any account read or navigation event. */
async function mount() {
  const logout = await bindPageLogout();
  createRoot(document.getElementById('root')!).render(
    <ColorModeProvider>
      <AccountEntry logout={logout} />
    </ColorModeProvider>,
  );
}

void mount();
