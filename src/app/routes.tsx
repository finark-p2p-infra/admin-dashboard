import { AccountBalanceOutlined, CalculateOutlined, PercentRounded, PersonOutlineRounded, ReceiptLongRounded } from '@mui/icons-material';
import { Button, Stack, Typography } from '@mui/material';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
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

/** Apply the same entitlement checks to links and direct entry, for every Fee and Wallet page. */
export function AppRoutes({ session, signOut, recheck }: {
  session: AdminSession; signOut: () => void; recheck: () => void;
}) {
  const pages: DashboardPage[] = [
    { path: '/account', label: 'My account', icon: <PersonOutlineRounded />, element: <MyAccount session={session} /> },
  ];
  if (import.meta.env.MODE === 'fee-history-verification') {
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
  const menu = <AccountMenu email={session.account.email} signOut={signOut} />;

  return (
    <Routes>
      <Route element={<AdminLayout navigation={allowed} accountMenu={menu} />}>
        <Route index element={<Navigate replace to="/account" />} />
        {allowed.map(({ path, element }) => <Route key={path} path={path} element={element} />)}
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
