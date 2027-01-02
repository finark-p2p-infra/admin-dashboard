import { Navigate, Route, Routes } from 'react-router-dom';
import AdminLayout from '../layouts/AdminLayout';
import OverviewPage from '../features/overview/pages/OverviewPage';
import UsersWalletsPage from '../features/users-wallets/pages/UsersWalletsPage';
import UserDetailsPage from '../features/users-wallets/pages/UserDetailsPage';
import CreateUserContainer from '../features/users-wallets/pages/CreateUserContainer';
import FeeConfigurationsPage from '../features/fees/pages/FeeConfigurationsPage';
import CreateFeePage from '../features/fees/pages/CreateFeePage';
import FeeRevenuePage from '../features/fees/pages/FeeRevenuePage';
import OffersPage from '../features/offers/pages/OffersPage';
import CreateOfferPage from '../features/offers/pages/CreateOfferPage';
import DiscoverOffersPage from '../features/offers/pages/DiscoverOffersPage';
import TransactionsPage from '../features/transactions/pages/TransactionsPage';
import NeedsReviewPage from '../features/exchanges/pages/NeedsReviewPage';
import { useQuery } from '@tanstack/react-query';
import { currencyMetadataQuery } from '../features/users-wallets/api/usersApi';
import DepositsPage from '../features/deposits/pages/DepositsPage';
import CreateDepositPage from '../features/deposits/pages/CreateDepositPage';
import TransfersPage from '../features/transfers/pages/TransfersPage';
import PlaceholderPage from '../shared/components/PlaceholderPage';

/** The private Wallet currency lookup belongs only to the standalone development rehearsal. */
function RehearsalDeposits() {
  const units = useQuery(currencyMetadataQuery).data?.minorUnits;
  return <DepositsPage units={units} />;
}

/** Keep private Wallet metadata out of signed-in Transfer reads. */
function RehearsalTransfers() {
  const units = useQuery(currencyMetadataQuery).data?.minorUnits;
  return <TransfersPage units={units} />;
}

/** Confine business rehearsals, including Transfer commands, to the loopback Vite servers. */
export default function RehearsalRoutes() {
  return (
    <Routes>
      <Route element={<AdminLayout rehearsal />}>
        <Route index element={<Navigate replace to="/users-wallets" />} />
        <Route path="overview" element={<OverviewPage />} />
        <Route path="deposits" element={<RehearsalDeposits />} />
        <Route path="deposits/new" element={<CreateDepositPage />} />
        <Route path="transfers" element={<RehearsalTransfers />} />
        <Route path="transactions" element={<TransactionsPage />} />
        <Route path="transactions/exchanges" element={<DiscoverOffersPage exchangeMode />} />
        <Route path="transactions/review" element={<NeedsReviewPage />} />
        <Route path="offers" element={<OffersPage />} />
        <Route path="offers/new" element={<CreateOfferPage />} />
        <Route path="offers/discover" element={<DiscoverOffersPage />} />
        <Route path="fees" element={<FeeConfigurationsPage />} />
        <Route path="fees/new" element={<CreateFeePage />} />
        <Route path="fees/revenue" element={<FeeRevenuePage />} />
        <Route path="users-wallets" element={<UsersWalletsPage />} />
        <Route path="users-wallets/new" element={<CreateUserContainer />} />
        <Route path="users-wallets/:userId" element={<UserDetailsPage />} />
        <Route path="*" element={<PlaceholderPage title="Page not found" />} />
      </Route>
    </Routes>
  );
}
