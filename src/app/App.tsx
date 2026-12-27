import { lazy, Suspense } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { SessionGate } from '../features/session/SessionGate';
import DashboardRequestBackdrop from '../shared/components/DashboardRequestBackdrop';
import { fullAmountLabel } from '../shared/fullAmount';
import { ColorModeProvider } from '../shared/theme/ColorModeContext';
import { QueryScope } from './providers';
import { AppRoutes } from './routes';

// Only the existing development servers set this label. Vite removes this import from built assets.
const Rehearsal = import.meta.env.DEV && fullAmountLabel
  && ['http://127.0.0.1:5173', 'http://127.0.0.1:5174'].includes(window.location.origin)
  ? lazy(() => import('./rehearsalRoutes')) : null;

/** Mount the existing workspace only after the Gateway verifies the browser session. */
export default function App() {
  return (
    <ColorModeProvider>
      <BrowserRouter>
        <QueryScope>
          {Rehearsal ? <>
            <Suspense fallback={null}><Rehearsal /></Suspense>
            <DashboardRequestBackdrop />
          </> : (
            <SessionGate>
              {(session, signOut, recheck) => (
                <QueryScope key={JSON.stringify([session.account, session.roles, session.permissions])}>
                  {/* Inline read progress keeps sign-out available while a search is in flight. */}
                  <AppRoutes session={session} signOut={signOut} recheck={recheck} />
                </QueryScope>
              )}
            </SessionGate>
          )}
        </QueryScope>
      </BrowserRouter>
    </ColorModeProvider>
  );
}
