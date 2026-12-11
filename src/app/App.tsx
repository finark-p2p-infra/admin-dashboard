import { BrowserRouter } from 'react-router-dom';
import DashboardRequestBackdrop from '../shared/components/DashboardRequestBackdrop';
import { AppProviders } from './providers';
import { AppRoutes } from './routes';

/** Render the dashboard routes and their shared HTTP loading indicator. */
export default function App() {
  return (
    <AppProviders>
      <BrowserRouter>
        <AppRoutes />
      </BrowserRouter>
      <DashboardRequestBackdrop />
    </AppProviders>
  );
}
