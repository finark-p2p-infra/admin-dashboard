import { Navigate, Route, Routes } from 'react-router-dom';
import { fullAmountLabel } from '../shared/fullAmount';
import AdminLayout from '../layouts/AdminLayout';
import OverviewPage from '../features/overview/pages/OverviewPage';
import UsersWalletsPage from '../features/users-wallets/pages/UsersWalletsPage';
import UserDetailsPage from '../features/users-wallets/pages/UserDetailsPage';
import CreateUserContainer from '../features/users-wallets/pages/CreateUserContainer';
import FeeConfigurationsPage from '../features/fees/pages/FeeConfigurationsPage';
import CreateFeePage from '../features/fees/pages/CreateFeePage';
import FeeCalculationHistoryPage from '../features/fees/pages/FeeCalculationHistoryPage';
import FeeRevenuePage from '../features/fees/pages/FeeRevenuePage';
import OffersPage from '../features/offers/pages/OffersPage';
import CreateOfferPage from '../features/offers/pages/CreateOfferPage';
import DiscoverOffersPage from '../features/offers/pages/DiscoverOffersPage';
import TransactionsPage from '../features/transactions/pages/TransactionsPage';
import NeedsReviewPage from '../features/exchanges/pages/NeedsReviewPage';
import DepositsPage from '../features/deposits/pages/DepositsPage';
import CreateDepositPage from '../features/deposits/pages/CreateDepositPage';
import TransfersPage from '../features/transfers/pages/TransfersPage';
import PlaceholderPage from '../shared/components/PlaceholderPage';

/** Define the dashboard routes, keeping synthetic fee policies read-only. */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AdminLayout />}>
        <Route index element={<Navigate replace to="/users-wallets" />} />
        <Route path="overview" element={<OverviewPage />} />
        <Route path="deposits" element={<DepositsPage />} />
        <Route path="deposits/new" element={<CreateDepositPage />} />
        <Route path="transfers" element={<TransfersPage />} />
        <Route path="transactions" element={<TransactionsPage />} />
        <Route path="transactions/exchanges" element={<DiscoverOffersPage exchangeMode />} />
        <Route path="transactions/review" element={<NeedsReviewPage />} />
        <Route path="offers" element={<OffersPage />} />
        <Route path="offers/new" element={<CreateOfferPage />} />
        <Route path="offers/discover" element={<DiscoverOffersPage />} />
        <Route path="fees" element={<FeeConfigurationsPage />} />
        <Route path="fees/new" element={fullAmountLabel ? <Navigate to="/fees" replace /> : <CreateFeePage />} />
        <Route path="fees/history" element={<FeeCalculationHistoryPage />} />
        <Route path="fees/revenue" element={<FeeRevenuePage />} />
        <Route path="users-wallets" element={<UsersWalletsPage />} />
        <Route path="users-wallets/new" element={<CreateUserContainer />} />
        <Route path="users-wallets/:userId" element={<UserDetailsPage />} />
        <Route path="*" element={<PlaceholderPage title="Page not found" />} />
      </Route>
    </Routes>
  );
}
