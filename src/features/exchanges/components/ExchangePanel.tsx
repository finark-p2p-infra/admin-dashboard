import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Card, Divider, Link, Snackbar, Stack, Typography } from '@mui/material';
import { Link as RouterLink } from 'react-router-dom';
import { isCurrencyScale, matchAmountUnits, type MinorUnits } from '../../../shared/utils/matchAmount';
import { submitExchangeConfirmation } from '../api/exchangeConfirmations';
import { quoteExchange, type ExchangeQuote } from '../api/exchangesApi';
import { exchangeSubmissionNotice } from '../casePresentation';

interface Terms { userId: string; sourceCurrency: string; targetCurrency: string; sendAmount: string }
interface QuoteDraft { selectionKey: string; quote: ExchangeQuote; retryKey?: string }
interface Props { search: Terms | null; offerIds: string[]; minorUnits: MinorUnits; onLockChange: (locked: boolean) => void }

/** Apply active currency scales to new budgets only. Keep locked quotes available for confirmation. */
export default function ExchangePanel({ search, offerIds, minorUnits, onLockChange }: Props) {
  const [draft, setDraft] = useState<QuoteDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [draftError, setDraftError] = useState('');
  const [notice, setNotice] = useState<ReturnType<typeof exchangeSubmissionNotice> | null>(null);
  const [clock, setClock] = useState(Date.now);
  const requestInProgress = useRef(false);
  const selectionKey = `${search?.userId ?? ''}|${search?.sourceCurrency ?? ''}|${search?.targetCurrency ?? ''}|${search?.sendAmount ?? ''}|${offerIds.join(',')}`;
  const canQuote = search !== null && offerIds.length > 0 && isCurrencyScale(minorUnits[search.targetCurrency])
    && matchAmountUnits(search.sendAmount, minorUnits[search.sourceCurrency]) !== null;
  const quote = draft?.selectionKey === selectionKey ? draft.quote : null;
  const expired = quote !== null && Date.parse(quote.expiresAt) <= clock;

  useEffect(() => { setDraft(null); setDraftError(''); }, [selectionKey]);
  useEffect(() => { onLockChange(busy); }, [busy, onLockChange]);
  useEffect(() => {
    if (!quote) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [quote]);

  /** Request a new quote using the original budget text and current currency metadata. */
  async function makeQuote() {
    if (!canQuote || requestInProgress.current) return;
    requestInProgress.current = true;
    setBusy(true);
    setDraftError('');
    setNotice(null);
    try {
      const response = await quoteExchange(search.userId, {
        offerIds, sourceCurrency: search.sourceCurrency, targetCurrency: search.targetCurrency, sourceAmount: search.sendAmount,
      }, minorUnits);
      setClock(Date.now());
      setDraft({ selectionKey, quote: response });
    } catch (error) {
      setDraftError(error instanceof Error ? error.message : 'Unable to obtain a quote.');
    } finally {
      requestInProgress.current = false;
      setBusy(false);
    }
  }

  /** Keep refused terms for explicit retry until expiry. Unknown confirmations use Exchange history. */
  async function confirmQuote() {
    if (!search || !draft || !quote || requestInProgress.current || Date.parse(quote.expiresAt) <= Date.now()) return;
    requestInProgress.current = true;
    setBusy(true);
    setDraftError('');
    setNotice(null);
    try {
      const outcome = await submitExchangeConfirmation(search.userId, quote.quoteId, draft.retryKey);
      setDraft(outcome.kind === 'rejected' && outcome.retryKey ? { ...draft, retryKey: outcome.retryKey } : null);
      setNotice(exchangeSubmissionNotice(outcome, quote.unallocatedSourceAmount));
    } finally {
      requestInProgress.current = false;
      setBusy(false);
    }
  }

  return (
    <Card component="section" aria-labelledby="exchange-quote-heading" variant="outlined" sx={{ mt: 2.5, p: 3 }}>
      <Typography id="exchange-quote-heading" variant="h6" component="h2">Review exchange</Typography>
      {draftError && <Alert severity="error" sx={{ mt: 2, overflowWrap: 'anywhere' }}>{draftError}</Alert>}
      {quote ? (
        <Stack spacing={1.2} sx={{ mt: 2 }}>
          <Typography variant="body2">User ID: {search?.userId}</Typography>
          <Typography>Requested: {quote.requestedSourceAmount} {quote.sourceCurrency}</Typography>
          <Typography>Covered: {quote.sourceAmount} {quote.sourceCurrency}</Typography>
          <Typography>Unmatched: {quote.unallocatedSourceAmount} {quote.sourceCurrency} · Any unused funds stay in the sending wallet.</Typography>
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
          <Stack direction="row" gap={1} flexWrap="wrap">
            <Button variant="contained" disabled={busy || expired} onClick={() => void confirmQuote()}>Confirm exchange</Button>
            <Button disabled={!canQuote || busy} onClick={() => void makeQuote()}>Refresh quote</Button>
          </Stack>
        </Stack>
      ) : (
        <>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Select offers above to request a quote.
          </Typography>
          <Button variant="contained" sx={{ mt: 2 }} disabled={!canQuote || busy} onClick={() => void makeQuote()}>Review quote</Button>
        </>
      )}
      {/* Keep a refused quote's confirmation controls accessible while its warning is visible. */}
      <Snackbar open={notice !== null} anchorOrigin={{ vertical: quote ? 'top' : 'bottom', horizontal: 'right' }}
        autoHideDuration={notice?.severity === 'success' ? 8000 : undefined}
        onClose={(_, reason) => { if (reason !== 'clickaway') setNotice(null); }}>
        {notice ? <Alert severity={notice.severity} sx={{ overflowWrap: 'anywhere' }} onClose={() => setNotice(null)}>
          {notice.message} {notice.path && <Link component={RouterLink} to={notice.path} color="inherit">{notice.link}</Link>}
        </Alert> : undefined}
      </Snackbar>
    </Card>
  );
}
