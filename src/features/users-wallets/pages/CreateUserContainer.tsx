import { rehearsal } from '../../../shared/fullAmount';
import type { AdminSession } from '../../session/sessionApi';
import { useEffect, useRef, useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import { Button, Link, Stack } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { ApiError, apiMessage, clearPendingWallet, createUser, createWallets, currencyMetadataQuery, savePendingWallet, uncertainOutcome, uncertainUserOutcome, withReference } from '../api/usersApi';
import CreateUserPage from './CreateUserPage';
import type { CreateUserFormValues } from './CreateUserPage';

/** Coordinate user and wallet creation with one traceable warning for each unresolved operation. */
export default function CreateUserContainer({ session, recheck }: { session?: AdminSession; recheck?: () => void }) {
  const pendingKey = session ? 'pending-customer-' + session.account.id : 'p2p-admin.pending-user';
  const live = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const navigate = useNavigate();
  const currencies = useQuery({ ...currencyMetadataQuery, enabled: rehearsal });
  const [error, setError] = useState<React.ReactNode>('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [uncertainUser, setUncertainUser] = useState(() => {
    try { return sessionStorage.getItem(pendingKey) || ''; } catch { return ''; }
  });

  /** Save reconciliation details before submitting and surface only reviewed failure messages. */
  async function handleSubmit(values: CreateUserFormValues) {
    // A ref prevents duplicate requests before React has rendered the disabled state.
    if (submittingRef.current || uncertainUser) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      setError('');
      // A signed-in browser retains only an unresolved flag. Never persist customer contact details.
      try { sessionStorage.setItem(pendingKey, session ? 'pending' : values.email); }
      catch {
        setError('Browser session storage is unavailable. Enable it before creating a user so an interrupted request can be reconciled.');
        return;
      }
      let user;
      try { user = await createUser(values, session); }
      catch (cause) {
        if (!live.current) return;
        if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) recheck?.();
        if (uncertainUserOutcome(cause)) {
          setUncertainUser(values.email);
          if (cause instanceof ApiError && cause.correlationId) setError(<span>Reference {cause.correlationId}</span>);
        } else { sessionStorage.removeItem(pendingKey); setError(apiMessage(cause, 'User creation failed.')); }
        return;
      }
      // A late success from an abandoned page must not clear the next form's pending marker.
      if (!live.current) return;
      sessionStorage.removeItem(pendingKey);
      if (rehearsal && values.createWallet) {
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
    } finally {
      submittingRef.current = false;
      if (live.current) setSubmitting(false);
    }
  }

  return <CreateUserPage onSubmit={handleSubmit} isSubmitting={submitting} isBlocked={Boolean(uncertainUser)} error={uncertainUser ? <Stack spacing={1}>
      <span>A previous creation request may have succeeded. Check the <Link component={RouterLink} to="/users-wallets">users list</Link> before creating another user.</span>
      {error}
      <Button color="inherit" size="small" onClick={() => { sessionStorage.removeItem(pendingKey); setUncertainUser(''); setError(''); }}>I checked the users list</Button>
    </Stack> : error}
    availableCurrencies={currencies.data?.currencies ?? []} currencyError={currencies.isError
      ? withReference('Unable to load wallet currencies. You can still create a user without wallets.', currencies.error) : undefined}
    currenciesLoading={currencies.isLoading} />;
}
