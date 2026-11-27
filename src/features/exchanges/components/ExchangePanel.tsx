import { useEffect, useState } from 'react';
import { Alert, Box, Button, Card, Divider, Stack, Typography } from '@mui/material';
import { confirmExchange, getExchange, quoteExchange, uncertainExchangeOutcome } from '../api/exchangesApi';
import type { ExchangeQuote, ExchangeResult } from '../api/exchangesApi';

const STORAGE_KEY = 'p2p-exchange-confirmation-v1';
interface Attempt { userId: string; quoteId: string; key: string; quote?: ExchangeQuote; result?: ExchangeResult }
interface Terms { userId: string; sourceCurrency: string; targetCurrency: string; sendAmount: string }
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

/** Review a quote and recover or inspect its durable settlement without duplicating a confirmation. */
export default function ExchangePanel({ search, offerIds, onLockChange }: Props) {
  const [quote, setQuote] = useState<ExchangeQuote | null>(null);
  const [attempt, setAttempt] = useState<Attempt | null>(loadAttempt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [clock, setClock] = useState(Date.now());
  const selectionKey = `${search?.userId ?? ''}|${search?.sourceCurrency ?? ''}|${search?.targetCurrency ?? ''}|${search?.sendAmount ?? ''}|${offerIds.join(',')}`;

  useEffect(() => { setQuote(null); setError(''); }, [selectionKey]);
  useEffect(() => { onLockChange(Boolean(attempt) || busy); }, [attempt, busy, onLockChange]);
  useEffect(() => { const timer = window.setInterval(() => setClock(Date.now()), 1000); return () => window.clearInterval(timer); }, []);

  /** Save recovery details before any confirmation can reach the backend. */
  function saveAttempt(value: Attempt) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    setAttempt(value);
  }

  /** Request a fresh quote for the selected user and ordered offers. */
  async function makeQuote() {
    if (!search || !offerIds.length) return;
    setBusy(true); setError('');
    try { setQuote(await quoteExchange(search.userId, { offerIds, sourceCurrency: search.sourceCurrency, targetCurrency: search.targetCurrency, sourceAmount: search.sendAmount })); }
    catch (err) { setError(err instanceof Error ? err.message : 'Unable to obtain a quote.'); }
    finally { setBusy(false); }
  }

  /** Submit or safely replay the same confirmation, even after a timeout or quote expiry. */
  async function submit(value: Attempt) {
    setBusy(true); setError('');
    // Never send if the recovery key cannot first be persisted.
    try { saveAttempt(value); } catch {
      setError('Unable to save confirmation recovery details. Check browser storage and try again.');
      setBusy(false); return;
    }
    let result: ExchangeResult;
    try { result = await confirmExchange(value.userId, value.key, value.quoteId); }
    catch (err) {
      // After an ambiguous attempt, even a later rejection must not erase its recovery identity.
      if (!attempt && !uncertainExchangeOutcome(err)) {
        localStorage.removeItem(STORAGE_KEY); setAttempt(null);
      }
      setError(err instanceof Error ? err.message : 'Unable to confirm exchange.');
      setBusy(false); return;
    }
    try { saveAttempt({ ...value, result }); }
    catch { setAttempt({ ...value, result }); setError('Exchange status could not be saved locally. Retry confirmation with the same key after reloading.'); }
    finally { setBusy(false); }
  }

  /** Retrieve the latest durable status without implying that a read progresses settlement. */
  async function refresh() {
    if (!attempt?.result) return;
    setBusy(true); setError('');
    try { saveAttempt({ ...attempt, result: await getExchange(attempt.userId, attempt.result.batchId) }); }
    catch (err) { setError(err instanceof Error ? err.message : 'Unable to load exchange status.'); }
    finally { setBusy(false); }
  }

  /** Remove a completed local recovery record after its status has been reviewed. */
  function startAnother() { localStorage.removeItem(STORAGE_KEY); setAttempt(null); setQuote(null); setError(''); }

  const expired = quote ? Date.parse(quote.expiresAt) <= clock : false;
  return <Card component="section" variant="outlined" sx={{ p: 3, mt: 2.5 }}>
    <Typography variant="h6" component="h2">{attempt ? 'Exchange status' : 'Review exchange'}</Typography>
    {error && <Alert severity="error" sx={{ mt: 2 }}>{error}</Alert>}
    {!attempt && !quote && <><Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Select offers above, then request an expiring quote. Availability and fees are checked again.</Typography>
      <Button variant="contained" sx={{ mt: 2 }} disabled={!search || !offerIds.length || busy} onClick={() => void makeQuote()}>{busy ? 'Loading quote…' : 'Review quote'}</Button></>}
    {!attempt && quote && <Stack spacing={1.2} sx={{ mt: 2 }}>
      <Typography>Requested: {quote.requestedSourceAmount} {quote.sourceCurrency}</Typography>
      <Typography>Covered: {quote.sourceAmount} {quote.sourceCurrency}</Typography>
      <Typography>Unmatched: {quote.unallocatedSourceAmount} {quote.sourceCurrency}</Typography>
      <Typography>Gross received: {quote.targetAmount} {quote.targetCurrency}</Typography>
      <Typography>Expires: {new Date(quote.expiresAt).toLocaleString()}</Typography>
      {expired && <Alert severity="warning">This quote has expired. Request a new quote.</Alert>}
      {quote.legs.map((leg, index) => <Box key={leg.offerId} sx={{ pt: 1 }}><Divider sx={{ mb: 1 }} />
        <Typography fontWeight={700}>Offer {index + 1}: {leg.offerId}</Typography>
        <Typography variant="body2">Send {leg.sourceAmount} {quote.sourceCurrency} · Receive {leg.targetAmount} {quote.targetCurrency}</Typography>
        <Typography variant="body2">Rate: 1 {quote.targetCurrency} = {leg.rate} {quote.sourceCurrency}</Typography>
        <Typography variant="body2">User fee: {leg.customerFee.feeAmount} {leg.customerFee.feeCurrency} ({leg.customerFee.deductionSource})</Typography>
        <Typography variant="body2">Total send debit: {leg.customerFee.totalSendDebitAmount} {quote.sourceCurrency} · Net received: {leg.customerFee.netReceiveAmount} {quote.targetCurrency}</Typography>
      </Box>)}
      <Stack direction="row" gap={1} flexWrap="wrap"><Button variant="contained" disabled={busy || expired} onClick={() => { if (search) void submit({ userId: search.userId, quoteId: quote.quoteId, key: crypto.randomUUID(), quote }); }}>{busy ? 'Confirming…' : 'Confirm exchange'}</Button>
        <Button disabled={busy} onClick={() => void makeQuote()}>Refresh quote</Button></Stack>
    </Stack>}
    {attempt && <Stack spacing={1.5} sx={{ mt: 2 }}>
      <Typography variant="body2">Quote: {attempt.quoteId}</Typography>
      {attempt.quote && <Typography>Requested: {attempt.quote.requestedSourceAmount} {attempt.quote.sourceCurrency} · Covered: {attempt.quote.sourceAmount} {attempt.quote.sourceCurrency} · Unmatched: {attempt.quote.unallocatedSourceAmount} {attempt.quote.sourceCurrency}</Typography>}
      {!attempt.result ? <Alert severity="warning">The confirmation outcome may be unknown. Retry the same request to recover its status; do not create another exchange for these offers.</Alert> : <>
        <Typography>Exchange: {attempt.result.batchId}</Typography><Typography fontWeight={700}>Status: {attempt.result.status}</Typography>
        <Typography>Settlement target requested: {attempt.result.requestedAmount} {attempt.result.targetCurrency} · Settled: {attempt.result.allocatedAmount} {attempt.result.targetCurrency} · Remaining: {attempt.result.remainingAmount} {attempt.result.targetCurrency}</Typography>
        {attempt.result.legs.map((leg) => <Box key={leg.matchId}><Divider sx={{ mb: 1 }} /><Typography variant="body2">Offer {leg.offerId}</Typography><Typography variant="body2">Status: {leg.status} · Transaction: {leg.transactionId ?? 'Not yet created'}</Typography></Box>)}
      </>}
      <Stack direction="row" gap={1} flexWrap="wrap">
        <Button variant="contained" disabled={busy} onClick={() => void submit(attempt)}>{busy ? 'Working…' : attempt.result ? 'Resume settlement' : 'Retry confirmation'}</Button>
        {attempt.result && <Button disabled={busy} onClick={() => void refresh()}>Refresh status</Button>}
        {attempt.result && attempt.result.status !== 'PENDING' && <Button disabled={busy} onClick={startAnother}>Start another exchange</Button>}
      </Stack>
      {attempt.result?.status === 'PENDING' && <Typography variant="body2" color="text.secondary">Refresh reads the current status. Resume settlement retries the same confirmation safely.</Typography>}
    </Stack>}
  </Card>;
}
