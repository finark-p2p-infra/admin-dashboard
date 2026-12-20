import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Card, Divider, Link, MenuItem, Snackbar, Stack, TextField, Typography } from '@mui/material';
import { fullAmountLabel } from '../../../shared/fullAmount';
import { Link as RouterLink } from 'react-router-dom';
import { isCurrencyScale, matchAmountUnits, type MinorUnits } from '../../../shared/utils/matchAmount';
import { submitExchangeConfirmation } from '../api/exchangeConfirmations';
import { editAllocation, quoteExchange, type Allocation, type ExchangeQuote } from '../api/exchangesApi';
import { exchangeSubmissionNotice } from '../casePresentation';

interface Terms { userId: string; sourceCurrency: string; targetCurrency: string; sendAmount: string }
interface QuoteDraft { selectionKey: string; quote: ExchangeQuote; retryKey?: string }
interface Props { search: Terms | null; offerIds: string[]; minorUnits: MinorUnits; onLockChange: (locked: boolean) => void }

/** Keep the customer's explicit intent separate from manual inputs, even at the affordable maximum. */
function AllocationEditor({ rows, search, disabled, onChange }: {
  rows: Allocation[]; search: Terms; disabled: boolean; onChange: (edit: Allocation) => void;
}) {
  return <Stack spacing={2} mt={1.5}>
    <Typography variant="body2" color="text.secondary">
      Choose how much to send or receive for each offer. Use remaining budget on one offer to authorize eligible rounding.
      Editing any amount clears that selection.
    </Typography>
    {rows.map((row, index) => {
      const { offerId } = row;
      const send = 'sendAmount' in row;
      const auto = 'useRemainingBudget' in row;
      const label = 'Offer ' + (index + 1);
      return <Stack key={offerId} spacing={1}>
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{label} · {offerId}</Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} gap={1}>
          <TextField select size="small" label="Enter" value={send ? 'send' : 'receive'} disabled={disabled}
            sx={{ minWidth: 150 }} onChange={e => onChange(e.target.value === 'send' ? { offerId, sendAmount: '' } : { offerId, receiveAmount: '' })}>
            <MenuItem value="send">Send {search.sourceCurrency}</MenuItem>
            <MenuItem value="receive">Receive {search.targetCurrency}</MenuItem>
          </TextField>
          <TextField size="small" label={label + ' amount'} disabled={disabled} slotProps={{ htmlInput: { inputMode: 'decimal' } }}
            value={auto ? '' : send ? row.sendAmount : row.receiveAmount} placeholder={auto ? 'Remaining budget' : '0.00'}
            onChange={e => onChange(send ? { offerId, sendAmount: e.target.value } : { offerId, receiveAmount: e.target.value })} />
          <Button disabled={disabled} aria-pressed={auto} variant={auto ? 'contained' : 'outlined'}
            onClick={() => onChange(auto ? { offerId, receiveAmount: '' } : { offerId, useRemainingBudget: true })}>
            {auto ? 'Clear remaining budget' : 'Use remaining budget'}
          </Button>
        </Stack>
      </Stack>;
    })}
  </Stack>;
}

/** Review the locked debit and automatic rounding terms before sending a single confirmation. */
export default function ExchangePanel({ search, offerIds, minorUnits, onLockChange }: Props) {
  const [draft, setDraft] = useState<QuoteDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [draftError, setDraftError] = useState('');
  const [notice, setNotice] = useState<ReturnType<typeof exchangeSubmissionNotice> | null>(null);
  const [clock, setClock] = useState(Date.now);
  const requestInProgress = useRef(false);
  const [allocations, setAllocations] = useState<Allocation[]>([]);
  const [editing, setEditing] = useState(false);
  const budgetKey = `${search?.userId ?? ''}|${search?.sourceCurrency ?? ''}|${search?.targetCurrency ?? ''}|${search?.sendAmount ?? ''}`;
  const priorBudget = useRef(budgetKey);
  const selectionKey = budgetKey + '|' + offerIds.join(',');
  const complete = !fullAmountLabel || (allocations.length === offerIds.length && allocations.every((row, i) =>
    row.offerId === offerIds[i] && ('useRemainingBudget' in row || (search && ('sendAmount' in row
      ? matchAmountUnits(row.sendAmount, minorUnits[search.sourceCurrency]) !== null
      : matchAmountUnits(row.receiveAmount, minorUnits[search.targetCurrency]) !== null)))));
  const canQuote = search !== null && offerIds.length > 0 && isCurrencyScale(minorUnits[search.targetCurrency])
    && matchAmountUnits(search.sendAmount, minorUnits[search.sourceCurrency]) !== null;
  const quote = !editing && draft?.selectionKey === selectionKey ? draft.quote : null;
  const expired = quote !== null && Date.parse(quote.expiresAt) <= clock;

  useEffect(() => {
    setDraft(null); setDraftError(''); setEditing(false);
    if (fullAmountLabel) {
      const unchanged = priorBudget.current === budgetKey;
      priorBudget.current = budgetKey;
      // Adding or removing a row keeps manual inputs for this budget, but always revokes rounding consent.
      setAllocations(rows => offerIds.map(offerId => {
        const row = unchanged && rows.find(item => item.offerId === offerId);
        return row && !('useRemainingBudget' in row) ? row : { offerId, receiveAmount: '' };
      }));
    }
  }, [selectionKey]);
  useEffect(() => { onLockChange(busy); }, [busy, onLockChange]);
  useEffect(() => {
    if (!quote) return;
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [quote]);

  /** Request a new quote using the original budget text and current currency metadata. */
  async function makeQuote() {
    if (!canQuote || !complete || requestInProgress.current) return;
    requestInProgress.current = true;
    setBusy(true);
    setDraftError('');
    setNotice(null);
    try {
      const response = await quoteExchange(search.userId, {
        offerIds, sourceCurrency: search.sourceCurrency, targetCurrency: search.targetCurrency, sourceAmount: search.sendAmount,
        selections: fullAmountLabel ? allocations : undefined,
      }, minorUnits);
      setClock(Date.now());
      setEditing(false);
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
      if (fullAmountLabel && outcome.kind !== 'rejected') setAllocations(offerIds.map(offerId => ({ offerId, receiveAmount: '' })));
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
          {quote.quotedTerms ? <>
            <Typography>Exchanged principal · {quote.quotedTerms.principal} {quote.sourceCurrency}</Typography>
            <Typography>Proposed rounding · {quote.quotedTerms.proposedCharge} {quote.sourceCurrency}</Typography>
            <Typography fontWeight={700}>Total debit · {quote.quotedTerms.totalDebit} {quote.sourceCurrency}</Typography>
            <Typography>Gross receipt · {quote.targetAmount} {quote.targetCurrency}</Typography>
            <Typography fontWeight={700}>Net receipt · {quote.quotedTerms.netReceipt} {quote.targetCurrency}</Typography>
            <Typography>Remaining budget · {quote.quotedTerms.unspentSourceAmount} {quote.sourceCurrency}</Typography>
            {quote.quotedTerms.reason === 'ELIGIBLE' && <Typography variant="body2" color="text.secondary">
              The total includes rounding. Matching collects it automatically once all offers settle.
            </Typography>}
          </> : <>
            <Typography>Covered: {quote.sourceAmount} {quote.sourceCurrency}</Typography>
            <Typography>Unmatched: {quote.unallocatedSourceAmount} {quote.sourceCurrency} · Any unused funds stay in the sending wallet.</Typography>
            <Typography>Gross received: {quote.targetAmount} {quote.targetCurrency}</Typography>
          </>}
          <Typography>Expires: {new Date(quote.expiresAt).toLocaleString()}</Typography>
          {expired && <Alert severity="warning">This quote has expired. Request a new quote.</Alert>}
          {quote.legs.map((leg, index) => (
            <Box key={leg.offerId} sx={{ pt: 1 }}>
              <Divider sx={{ mb: 1 }} />
              <Typography fontWeight={700}>Offer {index + 1}: {leg.offerId}</Typography>
              <Typography variant="body2">Send {leg.sourceAmount} {quote.sourceCurrency} · Gross receipt {leg.targetAmount} {quote.targetCurrency}</Typography>
              <Typography variant="body2">Rate: 1 {quote.targetCurrency} = {leg.rate} {quote.sourceCurrency}</Typography>
              <Typography variant="body2">Matcher fee · {leg.customerFee.feeAmount} {leg.customerFee.feeCurrency}</Typography>
              <Typography variant="body2">Total send debit: {leg.customerFee.totalSendDebitAmount} {quote.sourceCurrency} · Net received: {leg.customerFee.netReceiveAmount} {quote.targetCurrency}</Typography>
            </Box>
          ))}
          <Stack direction="row" gap={1} flexWrap="wrap">
            <Button variant="contained" disabled={busy || expired} onClick={() => void confirmQuote()}>Confirm exchange</Button>
            <Button disabled={!canQuote || busy} onClick={() => void makeQuote()}>Refresh quote</Button>
            {fullAmountLabel && <Button disabled={busy} onClick={() => setEditing(true)}>Edit amounts</Button>}
          </Stack>
        </Stack>
      ) : (
        <>
          {fullAmountLabel && search && offerIds.length > 0 ? <AllocationEditor rows={allocations} search={search} disabled={busy}
            onChange={row => {
              setAllocations(editAllocation(allocations, row, draft?.quote));
              setDraft(null);
              setDraftError('');
            }} /> : <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Select offers above to request a quote.
          </Typography>}
          <Button variant="contained" sx={{ mt: 2 }} disabled={!canQuote || !complete || busy} onClick={() => void makeQuote()}>Review quote</Button>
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
