import { Navigate, Route, Routes } from 'react-router-dom';
import AdminLayout from '../layouts/AdminLayout';
import UsersWalletsPage from '../features/users-wallets/pages/UsersWalletsPage';
import UserDetailsPage from '../features/users-wallets/pages/UserDetailsPage';
import CreateSampleUserPage from '../features/users-wallets/pages/CreateSampleUserPage';
import PlaceholderPage from '../shared/components/PlaceholderPage';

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
        <Route path="fees" element={<PlaceholderPage title="Fees" />} />
        <Route path="users-wallets" element={<UsersWalletsPage />} />
        <Route path="users-wallets/new" element={<CreateSampleUserPage />} />
        <Route path="users-wallets/:userId" element={<UserDetailsPage />} />
        <Route path="*" element={<PlaceholderPage title="Page not found" />} />
      </Route>
    </Routes>
  );
}
