import { PersonOutlineRounded } from '@mui/icons-material';
import { Button, Stack, Typography } from '@mui/material';
import { Link, Navigate, Route, Routes } from 'react-router-dom';
import AdminLayout from '../layouts/AdminLayout';
import { AccountMenu, MyAccount } from '../features/session/Account';
import type { AdminSession } from '../features/session/sessionApi';

interface DashboardPage {
  path: string;
  label: string;
  icon: React.ReactNode;
  element: React.ReactNode;
  permission?: string;
}

/** Use one approved set for links and direct navigation. A grant alone cannot activate a business page. */
export function AppRoutes({ session, signOut }: { session: AdminSession; signOut: () => void }) {
  const pages: DashboardPage[] = [
    { path: '/account', label: 'My account', icon: <PersonOutlineRounded />, element: <MyAccount session={session} /> },
  ];
  const allowed = pages.filter(page => !page.permission || session.permissions.includes(page.permission));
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
