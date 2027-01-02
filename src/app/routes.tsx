import UsersWalletsPage from '../features/users-wallets/pages/UsersWalletsPage';
import UserDetailsPage from '../features/users-wallets/pages/UserDetailsPage';
import CreateUserContainer from '../features/users-wallets/pages/CreateUserContainer';
import WalletLookupPage from '../features/users-wallets/pages/WalletLookupPage';
import { profileGrants, walletGrants } from '../features/users-wallets/api/usersApi';
import { AccountBalanceOutlined, PeopleOutlineRounded, ArrowDownwardRounded, ArrowUpwardRounded, CalculateOutlined, CompareArrowsRounded, LocalOfferOutlined, PercentRounded, PersonOutlineRounded, ReceiptLongRounded, RuleOutlined, SwapHorizRounded } from '@mui/icons-material';
import { Button, Stack, Typography } from '@mui/material';
import { Link, Navigate, Route, Routes, useNavigate, useSearchParams } from 'react-router-dom';
import OffersPage from '../features/offers/pages/OffersPage';
import TransactionsPage from '../features/transactions/pages/TransactionsPage';
import { AdminReadAccess } from '../shared/http/AdminReadAccess';
import CreateDepositPage from '../features/deposits/pages/CreateDepositPage';
import { canCreateDeposit } from '../features/deposits/api/createDepositApi';
import DepositsPage from '../features/deposits/pages/DepositsPage';
import { depositGrants } from '../features/deposits/api/depositsApi';
import TransfersPage from '../features/transfers/pages/TransfersPage';
import { transferGrants } from '../features/transfers/api/transfersApi';
import { exchangeGrants } from '../features/exchanges/ExchangeAccess';
import ExchangeHistoryView from '../features/exchanges/components/ExchangeHistoryView';
import OperationsCaseQueue from '../features/exchanges/components/OperationsCaseQueue';
import AdminLayout from '../layouts/AdminLayout';
import {
  feeConfigPermission, feeCreatePermission, feeHistoryPermission, feeParticipantPermission, feePreviewPermission,
  feePricingPermission, feeRoundingPermission,
} from '../features/fees/api/feesApi';
import FeeCalculationHistoryPage from '../features/fees/pages/FeeCalculationHistoryPage';
import FeeRevenuePage from '../features/fees/pages/FeeRevenuePage';
import FeeSettingsPage from '../features/fees/pages/FeeSettingsPage';
import FeeSimulatorPage from '../features/fees/pages/FeeSimulatorPage';
import { AccountMenu, MyAccount } from '../features/session/Account';
import type { AdminSession } from '../features/session/sessionApi';

interface DashboardPage {
  path: string;
  label: string;
  icon: React.ReactNode;
  element: React.ReactNode;
  anyOf?: string[];
}

/** Keep the original batch and case deep links without mounting the rehearsal trading screens. */
function ExchangePage({ cases = false }: { cases?: boolean }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  if (cases && (params.get('view') === 'history' || params.has('status'))) {
    return <Navigate replace to={'/transactions/exchanges?' + params} />;
  }
  const batch = params.get('batchId') ?? '';
  const status = params.get('status') ?? '';
  return <Stack spacing={2.5}>
    <Typography component="h1" variant="h4">{cases ? 'Exchange cases' : 'Exchange history'}</Typography>
    {cases ? <OperationsCaseQueue key={params.get('offerId') ?? 'all'} /> :
      <ExchangeHistoryView key={status + ':' + batch} initialStatus={status} initialReference={batch} isQuoteLink={false}
        onOpenCase={id => navigate('/transactions/review?matchId=' + encodeURIComponent(id))} />}
  </Stack>;
}

/** Apply the same session grants to navigation and direct entry. Each optional history has its own grant. */
export function AppRoutes({ session, signOut, recheck }: {
  session: AdminSession; signOut: () => void; recheck: () => void;
}) {
  const createDeposit = import.meta.env.MODE === 'fee-history-verification' && canCreateDeposit(session);
  const pages: DashboardPage[] = [
    { path: '/account', label: 'My account', icon: <PersonOutlineRounded />, element: <MyAccount session={session} /> },
  ];
  if (import.meta.env.MODE === 'fee-history-verification') {
    if (!session.permissions.includes(profileGrants.read)) {
      pages.push({
        path: '/wallets', label: 'Customer wallets', icon: <AccountBalanceOutlined />,
        anyOf: [walletGrants.balances, walletGrants.ledger],
        element: <AdminReadAccess key={session.account.id} service="Wallet" permissions={session.permissions} recheck={recheck}>
          <WalletLookupPage />
        </AdminReadAccess>,
      });
    }
    pages.push({
      path: '/users-wallets', label: 'Customers', icon: <PeopleOutlineRounded />, anyOf: [profileGrants.read],
      element: <AdminReadAccess key={session.account.id} service="Customer" permissions={session.permissions} recheck={recheck}>
        <UsersWalletsPage />
      </AdminReadAccess>,
    }, {
      path: '/deposits', label: 'Deposits', icon: <ArrowDownwardRounded />, anyOf: [depositGrants.records],
      element: <AdminReadAccess key="deposits" service="Deposit" permissions={session.permissions} recheck={recheck}>
        <DepositsPage canCreate={createDeposit} session={session} />
      </AdminReadAccess>,
    }, {
      path: '/transfers', label: 'Transfers', icon: <ArrowUpwardRounded />, anyOf: [transferGrants.records],
      element: <AdminReadAccess key="transfers" service="Transfer" permissions={session.permissions} recheck={recheck}>
        <TransfersPage />
      </AdminReadAccess>,
    });
    const exchangePages = [
      { path: '/offers', label: 'Offers', icon: <LocalOfferOutlined />, permission: exchangeGrants.offers, view: <OffersPage /> },
      { path: '/transactions/exchanges', label: 'Exchanges', icon: <CompareArrowsRounded />, permission: exchangeGrants.batches, view: <ExchangePage /> },
      { path: '/transactions/review', label: 'Exchange cases', icon: <RuleOutlined />, permission: exchangeGrants.cases, view: <ExchangePage cases /> },
      { path: '/transactions', label: 'Transactions', icon: <SwapHorizRounded />, permission: exchangeGrants.transactions, view: <TransactionsPage /> },
    ];
    for (const { permission, view, ...link } of exchangePages) {
      pages.push({ ...link, anyOf: [permission], element:
        <AdminReadAccess service="Exchange" key={link.path} permissions={session.permissions} recheck={recheck}>{view}</AdminReadAccess> });
    }
    pages.push({
      path: '/fees/history', label: 'Fee history', icon: <ReceiptLongRounded />, anyOf: [feeHistoryPermission],
      element: <FeeCalculationHistoryPage permissions={session.permissions} recheck={recheck} />,
    }, {
      path: '/fees/simulator', label: 'Fee Simulator', icon: <CalculateOutlined />,
      anyOf: [feePricingPermission, feeParticipantPermission],
      element: <FeeSimulatorPage session={session} recheck={recheck} />,
    }, {
      path: '/fees/revenue', label: 'Revenue', icon: <AccountBalanceOutlined />, anyOf: ['wallet.revenue.read'],
      element: <FeeRevenuePage recheck={recheck} />,
    }, {
      path: '/fees/settings', label: 'Fee settings', icon: <PercentRounded />,
      anyOf: [feeConfigPermission, feeRoundingPermission, feePreviewPermission, feeCreatePermission],
      element: <FeeSettingsPage session={session} recheck={recheck} />,
    });
  }
  const allowed = pages.filter(page => !page.anyOf || page.anyOf.some(code => session.permissions.includes(code)));
  const profiles = allowed.some(page => page.path === '/users-wallets');
  const menu = <AccountMenu email={session.account.email} signOut={signOut} />;

  return (
    <Routes>
      <Route element={<AdminLayout navigation={allowed} accountMenu={menu} />}>
        <Route index element={<Navigate replace to="/account" />} />
        {allowed.map(({ path, element }) => <Route key={path} path={path} element={element} />)}
        {createDeposit && <Route path="/deposits/new" element={
          <AdminReadAccess key={session.account.id} service="Deposit" permissions={session.permissions} recheck={recheck}>
            <CreateDepositPage session={session} recheck={recheck} />
          </AdminReadAccess>} />}
        {profiles && <Route path="/users-wallets/new" element={session.permissions.includes(profileGrants.create)
          ? <AdminReadAccess key={session.account.id} service="Customer" permissions={session.permissions} recheck={recheck}>
              <CreateUserContainer session={session} recheck={recheck} />
            </AdminReadAccess>
          : <Navigate replace to="/users-wallets" />} />}
        {profiles && <Route path="/users-wallets/:userId" element={
          <AdminReadAccess key={session.account.id} service="Customer" permissions={session.permissions} recheck={recheck}>
            <UserDetailsPage session={session} recheck={recheck} />
          </AdminReadAccess>} />}
        <Route path="*" element={
          <Stack spacing={2} alignItems="flex-start">
            <Typography component="h1" variant="h4">Page unavailable</Typography>
            <Typography color="text.secondary">This page isn't available in your workspace.</Typography>
            <Button component={Link} to="/account" variant="contained">Go to my account</Button>
          </Stack>
        } />
      </Route>
    </Routes>
  );
}
