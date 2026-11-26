import { Navigate, Route, Routes } from 'react-router-dom';
import AdminLayout from '../layouts/AdminLayout';
import UsersWalletsPage from '../features/users-wallets/pages/UsersWalletsPage';
import UserDetailsPage from '../features/users-wallets/pages/UserDetailsPage';
import CreateUserContainer from '../features/users-wallets/pages/CreateUserContainer';
import FeeConfigurationsPage from '../features/fees/pages/FeeConfigurationsPage';
import CreateFeePage from '../features/fees/pages/CreateFeePage';
import FeeCalculationHistoryPage from '../features/fees/pages/FeeCalculationHistoryPage';
import PlaceholderPage from '../shared/components/PlaceholderPage';

/** Define the dashboard routes and their shared administrative layout. */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AdminLayout />}>
        <Route index element={<Navigate replace to="/users-wallets" />} />
        <Route path="overview" element={<PlaceholderPage title="Overview" />} />
        <Route path="deposits" element={<PlaceholderPage title="Deposits" />} />
        <Route path="transfers" element={<PlaceholderPage title="Transfers" />} />
        <Route path="transactions" element={<PlaceholderPage title="Transactions" />} />
        <Route path="offers" element={<PlaceholderPage title="Offers" />} />
        <Route path="offers/new" element={<PlaceholderPage title="Create Offers" />} />
        <Route path="fees" element={<FeeConfigurationsPage />} />
        <Route path="fees/new" element={<CreateFeePage />} />
        <Route path="fees/history" element={<FeeCalculationHistoryPage />} />
        <Route path="users-wallets" element={<UsersWalletsPage />} />
        <Route path="users-wallets/new" element={<CreateUserContainer />} />
        <Route path="users-wallets/:userId" element={<UserDetailsPage />} />
        <Route path="*" element={<PlaceholderPage title="Page not found" />} />
      </Route>
    </Routes>
  );
}
