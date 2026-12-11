import { useEffect, useState } from 'react';
import { Alert, Box, Button, Card, Divider, Stack, Typography } from '@mui/material';
import { confirmExchange, getExchange, quoteExchange, uncertainExchangeOutcome } from '../api/exchangesApi';
import type { ExchangeQuote, ExchangeResult } from '../api/exchangesApi';

const STORAGE_KEY = 'p2p-exchange-confirmation-v1';
const finalExchangeStatuses = new Set(['SETTLED', 'PARTIALLY_SETTLED', 'UNMATCHED']);
interface Attempt { userId: string; quoteId: string; key: string; quote?: ExchangeQuote; result?: ExchangeResult }
interface Terms { userId: string; sourceCurrency: string; targetCurrency: string; sendAmount: string }
interface QuoteDraft { selectionKey: string; quote: ExchangeQuote }
interface Props { search: Terms | null; offerIds: string[]; onLockChange: (locked: boolean) => void }

/** Restore a confirmation identity so an uncertain request is retried with its original key. */
function loadAttempt(): Attempt | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const item = JSON.parse(raw) as Attempt;
    return typeof item.userId === 'string' && typeof item.quoteId === 'string' && typeof item.key === 'string' ? item : null;
  } catch { return null; }
}

/** Review a quote for the current selection alongside any saved confirmation. */
export default function ExchangePanel({ search, offerIds, onLockChange }: Props) {
  const [draft, setDraft] = useState<QuoteDraft | null>(null);
  const [attempt, setAttempt] = useState<Attempt | null>(loadAttempt);
  const [busy, setBusy] = useState(false);
  const [draftError, setDraftError] = useState('');
  const [recoveryError, setRecoveryError] = useState('');
  const [clock, setClock] = useState(Date.now());
  const selectionKey = `${search?.userId ?? ''}|${search?.sourceCurrency ?? ''}|${search?.targetCurrency ?? ''}|${search?.sendAmount ?? ''}|${offerIds.join(',')}`;
  const savedExchangeIsFinal = finalExchangeStatuses.has(attempt?.result?.status ?? '');
  const recoveryRequired = Boolean(attempt) && !savedExchangeIsFinal;
  const canQuote = search !== null && offerIds.length > 0 && (!recoveryRequired || search.userId !== attempt?.userId);
  // Keep the submitted quote with its saved result and show only a fresh quote in the draft.
  const quote = canQuote && draft?.selectionKey === selectionKey && draft.quote.quoteId !== attempt?.quoteId
    ? draft.quote : null;
  const expired = quote !== null && Date.parse(quote.expiresAt) <= clock;

  useEffect(() => { setDraft(null); setDraftError(''); }, [selectionKey]);
  // Browsing can resume between requests while the original confirmation stays available.
  useEffect(() => { onLockChange(busy); }, [busy, onLockChange]);
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 1000); return () => window.clearInterval(timer); }, []);

  /** Persist the recovery record, or clear it when the confirmation is resolved. */
  function saveAttempt(value: Attempt | null) {
    if (value) localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    else localStorage.removeItem(STORAGE_KEY);
    setAttempt(value);
  }

  /** Request a quote for the current selection without replacing the saved confirmation. */
  async function makeQuote() {
    if (!canQuote || busy) return;
    setBusy(true); setDraftError('');
    try {
      const response = await quoteExchange(search.userId, {
        offerIds, sourceCurrency: search.sourceCurrency, targetCurrency: search.targetCurrency, sourceAmount: search.sendAmount,
      });
      setDraft({ selectionKey, quote: response });
    } catch (err) { setDraftError(err instanceof Error ? err.message : 'Unable to obtain a quote.'); }
    finally { setBusy(false); }
  }

  /** Start settlement for the current quote once any preceding exchange has a final outcome. */
  function confirmQuote() {
    if (!search || !quote || recoveryRequired || busy || expired) return;
    void submit({ userId: search.userId, quoteId: quote.quoteId, key: crypto.randomUUID(), quote });
  }

  /** Submit or safely replay the same confirmation, even after a timeout or quote expiry. */
  async function submit(value: Attempt) {
    const replay = attempt?.key === value.key && attempt.userId === value.userId && attempt.quoteId === value.quoteId;
    if (busy || (recoveryRequired && !replay)) return;
    setBusy(true);
    if (!replay) setDraftError('');
    setRecoveryError('');
    // Never send if the recovery key cannot first be persisted.
    try { saveAttempt(value); } catch {
      const reportError = replay ? setRecoveryError : setDraftError;
      reportError('Unable to save confirmation recovery details. Check browser storage and try again.');
      setBusy(false); return;
    }
    try {
      const result = await confirmExchange(value.userId, value.key, value.quoteId);
      try { saveAttempt({ ...value, result }); }
      catch {
        setAttempt({ ...value, result });
        setRecoveryError('Exchange status could not be saved locally. Retry confirmation with the same key after reloading.');
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to confirm exchange.';
      // An uncertain result or replay keeps the original recovery identity.
      if (replay || uncertainExchangeOutcome(err)) {
        setRecoveryError(message);
        return;
      }
      try {
        saveAttempt(attempt);
        setDraftError(message);
      } catch {
        setRecoveryError(`${message} Unable to update the saved confirmation. Check browser storage and try again.`);
      }
    } finally { setBusy(false); }
  }

  /** Retrieve the latest durable status without implying that a read progresses settlement. */
  async function refresh() {
    if (!attempt?.result) return;
    setBusy(true); setRecoveryError('');
    try { saveAttempt({ ...attempt, result: await getExchange(attempt.userId, attempt.result.batchId) }); }
    catch (err) { setRecoveryError(err instanceof Error ? err.message : 'Unable to load exchange status.'); }
    finally { setBusy(false); }
  }

  /** Clear the reviewed confirmation and keep any newly prepared draft quote. */
  function startAnother() {
    if (!attempt || !savedExchangeIsFinal || busy) return;
    try { saveAttempt(null); }
    catch {
      setRecoveryError('Unable to clear the reviewed exchange. Check browser storage and try again.');
      return;
    }
    setRecoveryError('');
    if (draft?.quote.quoteId === attempt.quoteId) {
      setDraft(null);
      setDraftError('');
    }
  }

  return (
    <Stack spacing={2.5} sx={{ mt: 2.5 }}>
      <Card component="section" aria-labelledby="exchange-quote-heading" variant="outlined" sx={{ p: 3 }}>
        <Typography id="exchange-quote-heading" variant="h6" component="h2">Review exchange</Typography>
        {draftError && <Alert severity="error" sx={{ mt: 2 }}>{draftError}</Alert>}
        {quote ? (
          <Stack spacing={1.2} sx={{ mt: 2 }}>
            <Typography variant="body2">User ID: {search?.userId}</Typography>
            <Typography>Requested: {quote.requestedSourceAmount} {quote.sourceCurrency}</Typography>
            <Typography>Covered: {quote.sourceAmount} {quote.sourceCurrency}</Typography>
            <Typography>Unmatched: {quote.unallocatedSourceAmount} {quote.sourceCurrency}</Typography>
            <Typography>Gross received: {quote.targetAmount} {quote.targetCurrency}</Typography>
            <Typography>Expires: {new Date(quote.expiresAt).toLocaleString()}</Typography>
            {expired && <Alert severity="warning">This quote has expired. Request a new quote.</Alert>}
            {quote.legs.map((leg, index) => (
              <Box key={leg.offerId} sx={{ pt: 1 }}>
                <Divider sx={{ mb: 1 }} />
                <Typography fontWeight={700}>Offer {index + 1}: {leg.offerId}</Typography>
                <Typography variant="body2">Send {leg.sourceAmount} {quote.sourceCurrency} · Receive {leg.targetAmount} {quote.targetCurrency}</Typography>
                <Typography variant="body2">Rate: 1 {quote.targetCurrency} = {leg.rate} {quote.sourceCurrency}</Typography>
                <Typography variant="body2">User fee: {leg.customerFee.feeAmount} {leg.customerFee.feeCurrency} ({leg.customerFee.deductionSource})</Typography>
                <Typography variant="body2">Total send debit: {leg.customerFee.totalSendDebitAmount} {quote.sourceCurrency} · Net received: {leg.customerFee.netReceiveAmount} {quote.targetCurrency}</Typography>
              </Box>
            ))}
            {recoveryRequired && (
              <Typography variant="body2" color="text.secondary">
                Resolve the saved exchange before confirming this quote.
              </Typography>
            )}
            <Stack direction="row" gap={1} flexWrap="wrap">
              <Button variant="contained" disabled={busy || expired || recoveryRequired} onClick={confirmQuote}>Confirm exchange</Button>
              <Button disabled={busy} onClick={() => void makeQuote()}>Refresh quote</Button>
            </Stack>
          </Stack>
        ) : (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {recoveryRequired && (!search || search.userId === attempt?.userId)
                ? 'Select another user and choose offers to request a quote.'
                : 'Select offers above, then request an expiring quote. Availability and fees are checked again.'}
            </Typography>
            <Button variant="contained" sx={{ mt: 2 }} disabled={!canQuote || busy} onClick={() => void makeQuote()}>Review quote</Button>
          </>
        )}
      </Card>
      {attempt && (
        <Card component="section" aria-labelledby="exchange-status-heading" variant="outlined" sx={{ p: 3 }}>
          <Typography id="exchange-status-heading" variant="h6" component="h2">Exchange status</Typography>
          {recoveryError && <Alert severity="error" sx={{ mt: 2 }}>{recoveryError}</Alert>}
          <Stack spacing={1.5} sx={{ mt: 2 }}>
            <Typography variant="body2">User ID: {attempt.userId}</Typography>
            <Typography variant="body2">Quote: {attempt.quoteId}</Typography>
            {attempt.quote && <Typography>Requested: {attempt.quote.requestedSourceAmount} {attempt.quote.sourceCurrency} · Covered: {attempt.quote.sourceAmount} {attempt.quote.sourceCurrency} · Unmatched: {attempt.quote.unallocatedSourceAmount} {attempt.quote.sourceCurrency}</Typography>}
            {attempt.result ? (
              <>
                <Typography>Exchange: {attempt.result.batchId}</Typography>
                <Typography fontWeight={700}>Status: {attempt.result.status}</Typography>
                <Typography>Settlement target requested: {attempt.result.requestedAmount} {attempt.result.targetCurrency} · Settled: {attempt.result.allocatedAmount} {attempt.result.targetCurrency} · Remaining: {attempt.result.remainingAmount} {attempt.result.targetCurrency}</Typography>
                {attempt.result.legs.map((leg) => (
                  <Box key={leg.matchId}>
                    <Divider sx={{ mb: 1 }} />
                    <Typography variant="body2">Offer {leg.offerId}</Typography>
                    <Typography variant="body2">Status: {leg.status} · Transaction: {leg.transactionId ?? 'Not yet created'}</Typography>
                  </Box>
                ))}
              </>
            ) : <Alert severity="warning">The confirmation outcome may be unknown. Retry the saved confirmation to recover its status.</Alert>}
            <Stack direction="row" gap={1} flexWrap="wrap">
              <Button variant="contained" disabled={busy} onClick={() => void submit(attempt)}>{attempt.result ? 'Resume settlement' : 'Retry confirmation'}</Button>
              {attempt.result && <Button disabled={busy} onClick={() => void refresh()}>Refresh status</Button>}
              {savedExchangeIsFinal && <Button disabled={busy} onClick={startAnother}>Start another exchange</Button>}
            </Stack>
            {attempt.result?.status === 'PENDING' && <Typography variant="body2" color="text.secondary">Refresh reads the current status. Resume settlement retries the same confirmation safely.</Typography>}
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
