import { useRef, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { Button, Link, Stack } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { ApiError, apiMessage, clearPendingWallet, createUser, createWallets, getCurrencies, savePendingWallet, uncertainOutcome, uncertainUserOutcome, withReference } from '../api/usersApi';
import CreateUserPage from './CreateUserPage';
import type { CreateUserFormValues } from './CreateUserPage';

/** Coordinate user and wallet creation with one traceable warning for each unresolved operation. */
export default function CreateUserContainer() {
  const navigate = useNavigate();
  const currencies = useQuery({ queryKey: ['wallet-currencies'], queryFn: getCurrencies, retry: false });
  const [error, setError] = useState<React.ReactNode>('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [uncertainUser, setUncertainUser] = useState(() => {
    try { return sessionStorage.getItem('p2p-admin.pending-user') || ''; } catch { return ''; }
  });

  /** Save reconciliation details before submitting and surface only reviewed failure messages. */
  async function handleSubmit(values: CreateUserFormValues) {
    // A ref prevents duplicate requests before React has rendered the disabled state.
    if (submittingRef.current || uncertainUser) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
    setError('');
    // User creation has no idempotency key, so retain the email for manual reconciliation.
    try { sessionStorage.setItem('p2p-admin.pending-user', values.email); }
    catch {
      setError('Browser session storage is unavailable. Enable it before creating a user so an interrupted request can be reconciled.');
      setSubmitting(false);
      return;
    }
    let user;
    try { user = await createUser(values); }
    catch (cause) {
      if (uncertainUserOutcome(cause)) {
        setUncertainUser(values.email);
        if (cause instanceof ApiError && cause.correlationId) setError(<span>Reference {cause.correlationId}</span>);
      } else { sessionStorage.removeItem('p2p-admin.pending-user'); setError(apiMessage(cause, 'User creation failed.')); }
      setSubmitting(false);
      return;
    }
    sessionStorage.removeItem('p2p-admin.pending-user');
    if (values.createWallet) {
      const pending = { userId: user.id, currencies: values.currencies, key: crypto.randomUUID() };
      try {
        // Retain the wallet key and payload before the request can have side effects.
        savePendingWallet(pending);
        await createWallets(user.id, pending.currencies, pending.key);
        clearPendingWallet(user.id);
      } catch (cause) {
        if (!uncertainOutcome(cause)) clearPendingWallet(user.id);
        const walletError = 'User created. ' + apiMessage(cause, 'Wallet creation could not be completed.');
        navigate(`/users-wallets/${encodeURIComponent(user.id)}`, { state: { created: true, walletError } });
        return;
      }
    }
    navigate(`/users-wallets/${encodeURIComponent(user.id)}`, { state: { created: true } });
    } finally { submittingRef.current = false; setSubmitting(false); }
  }

  return <CreateUserPage onSubmit={handleSubmit} isSubmitting={submitting} isBlocked={Boolean(uncertainUser)} error={uncertainUser ? <Stack spacing={1}>
      <span>The creation result for {uncertainUser} is unknown. Check the <Link component={RouterLink} to="/users-wallets">users list</Link> before creating another user.</span>
      {error}
      <Button color="inherit" size="small" onClick={() => { sessionStorage.removeItem('p2p-admin.pending-user'); setUncertainUser(''); setError(''); }}>I checked the users list</Button>
    </Stack> : error}
    availableCurrencies={currencies.data ?? []} currencyError={currencies.isError
      ? withReference('Unable to load wallet currencies. You can still create a user without wallets.', currencies.error) : undefined}
    currenciesLoading={currencies.isLoading} />;
}
