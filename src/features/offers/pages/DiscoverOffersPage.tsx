import { useEffect, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link as RouterLink } from 'react-router-dom';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import ArrowDownwardRoundedIcon from '@mui/icons-material/ArrowDownwardRounded';
import ArrowUpwardRoundedIcon from '@mui/icons-material/ArrowUpwardRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import {
  Alert, Autocomplete, Box, Button, Card, Checkbox, Chip, CircularProgress, Divider, IconButton,
  MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField,
  Tooltip, Typography,
} from '@mui/material';
import { amountHint, matchAmountUnits } from '../../../shared/utils/matchAmount';
import ExchangePanel from '../../exchanges/components/ExchangePanel';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { currencyMetadataQuery, listUsers } from '../../users-wallets/api/usersApi';
import type { UserRecord } from '../../users-wallets/types';
import { searchMarketplaceOffers } from '../api/offersApi';
import type { MarketplaceCursor, MarketplaceOffer } from '../api/offersApi';

interface SearchTerms {
  userId: string;
  sourceCurrency: string;
  targetCurrency: string;
  sendAmount: string;
}

/** Show open-ended offers and format dated offers in the operator's local time. */
function displayExpiry(value: string | null): string {
  if (value === null) return 'No expiry';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

/** Discover marketplace offers for an exact customer budget and keep the selected order for Matching. */
export default function DiscoverOffersPage({ exchangeMode = false }: { exchangeMode?: boolean }) {
  const [exchangeLocked, setExchangeLocked] = useState(false);
  const [user, setUser] = useState<UserRecord | null>(null);
  const [userInput, setUserInput] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [sourceCurrency, setSourceCurrency] = useState('');
  const [targetCurrency, setTargetCurrency] = useState('');
  const [sendAmount, setSendAmount] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [search, setSearch] = useState<SearchTerms | null>(null);
  const [generation, setGeneration] = useState(0);
  const [cursor, setCursor] = useState<MarketplaceCursor | null>(null);
  const [cursorHistory, setCursorHistory] = useState<Array<MarketplaceCursor | null>>([]);
  const [selected, setSelected] = useState<MarketplaceOffer[]>([]);

  useEffect(() => {
    const timer = window.setTimeout(() => setUserSearch(userInput.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [userInput]);
  const users = useQuery({ queryKey: ['offer-user-search', userSearch], queryFn: () => listUsers(userSearch, 'Active', 0),
    enabled: userSearch.length >= 2 && !user, retry: false });
  const currencies = useQuery(currencyMetadataQuery);
  const supported = currencies.data?.currencies ?? [];
  const minorUnits = currencies.isSuccess ? currencies.data.minorUnits : {};
  const sendHint = amountHint(sourceCurrency, minorUnits[sourceCurrency]);
  const searchPending = !user && userInput.trim() !== userSearch;
  const results = useQuery({
    queryKey: ['marketplace-offers', search, cursor, generation],
    queryFn: () => searchMarketplaceOffers({ ...search!, allowPartial: true, size: 20, cursor: cursor ?? undefined }, minorUnits),
    enabled: Boolean(search) && currencies.isSuccess, retry: false,
  });
  const offers = results.data?.content ?? [];

  /** Drop old results and selections whenever the user or search terms change. */
  function invalidateSearch() {
    setSearch(null);
    setCursor(null);
    setCursorHistory([]);
    setSelected([]);
    setFieldError('');
  }

  /** Validate the customer's sending currency and budget before querying the inverse maker pair. */
  function searchOffers(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) { setFieldError('Select the user whose exchange you are searching for.'); return; }
    if (!sourceCurrency || !targetCurrency || sourceCurrency === targetCurrency) { setFieldError('Choose two different currencies.'); return; }
    if (!supported.includes(sourceCurrency) || !supported.includes(targetCurrency)) { setFieldError('Choose supported currencies.'); return; }
    if (matchAmountUnits(sendAmount, minorUnits[sourceCurrency]) === null) { setFieldError(sendHint); return; }
    setFieldError('');
    setSelected([]);
    setCursor(null);
    setCursorHistory([]);
    setSearch({ userId: user.id, sourceCurrency, targetCurrency, sendAmount });
    // A repeated search is a fresh view of marketplace availability, not a cached page.
    setGeneration((current) => current + 1);
  }

  /** Add or remove an offer while preserving the order in which offers were selected. */
  function toggleOffer(offer: MarketplaceOffer) {
    setSelected((current) => current.some((item) => item.offerId === offer.offerId)
      ? current.filter((item) => item.offerId !== offer.offerId)
      : current.length < 20 ? [...current, offer] : current);
  }

  /** Move one selected offer to change the order used by a future quote. */
  function moveOffer(index: number, offset: number) {
    setSelected((current) => {
      const nextIndex = index + offset;
      if (nextIndex < 0 || nextIndex >= current.length) return current;
      const copy = [...current];
      [copy[index], copy[nextIndex]] = [copy[nextIndex], copy[index]];
      return copy;
    });
  }

  /** Move to the next live cursor page without discarding selections on earlier pages. */
  function nextPage() {
    if (!results.data?.nextCursor || results.isFetching) return;
    setCursorHistory((current) => [...current, cursor]);
    setCursor(results.data.nextCursor);
  }

  /** Return to the previous cursor page while retaining the selection order. */
  function previousPage() {
    if (!cursorHistory.length || results.isFetching) return;
    setCursor(cursorHistory[cursorHistory.length - 1]);
    setCursorHistory((current) => current.slice(0, -1));
  }

  return <Box>
    <Button component={RouterLink} to={exchangeMode ? "/transactions" : "/offers"} startIcon={<ArrowBackRoundedIcon />} sx={{ mb: 2, ml: -1 }}>{exchangeMode ? "Back to transactions" : "Back to offers"}</Button>
    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1} sx={{ mb: 0.75 }}>
      <Typography variant="h4" component="h1">{exchangeMode ? "Exchanges" : "Find offers"}</Typography><Chip label="Live marketplace" size="small" color="primary" variant="outlined" sx={{ alignSelf: { xs: 'flex-start', sm: 'center' } }} />
    </Stack>
    <Typography color="text.secondary" sx={{ mb: 2.5 }}>Search and select offers for a user’s exchange.</Typography>
    <Alert severity="info" sx={{ mb: 3 }}>Results are indicative and can change at any time. The selected user's own offers are excluded. Searching and selecting do not reserve funds, create a quote, or start settlement.</Alert>

    <Box component="fieldset" disabled={exchangeLocked} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}><Box component="form" onSubmit={searchOffers} noValidate>
      <Card variant="outlined" sx={{ p: { xs: 2, md: 3 }, mb: 2.5 }}>
        <Typography component="h2" variant="h6">Exchange search</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2.5 }}>Select an active user and enter the amount they want to send.</Typography>
        {fieldError && <Alert severity="error" sx={{ mb: 2 }}>{fieldError}</Alert>}
        {currencies.isError && <Alert severity="error" sx={{ mb: 2 }} action={<Button size="small" onClick={() => void currencies.refetch()}>Retry</Button>}>{currencies.error.message}</Alert>}
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: 'repeat(3, minmax(0, 1fr))' }, gap: 2 }}>
          <Autocomplete options={searchPending ? [] : users.data?.content ?? []} value={user} inputValue={userInput}
            filterOptions={(options) => options} loading={searchPending || users.isFetching}
            isOptionEqualToValue={(option, value) => option.id === value.id} getOptionLabel={(option) => `${option.name} · ${option.email}`}
            onInputChange={(_, value, reason) => {
              if (reason === 'input' || reason === 'clear') {
                setUserInput(value);
                // Typing a different name must not retain the previously selected user identity.
                if (user) setUser(null);
                invalidateSearch();
              }
            }}
            onChange={(_, next) => { setUser(next); setUserInput(next ? `${next.name} · ${next.email}` : ''); invalidateSearch(); }}
            noOptionsText={userSearch.length < 2 ? 'Type at least two characters' : users.isError ? 'Unable to load users' : 'No users found'}
            renderInput={(params) => <TextField {...params} required label="User" error={users.isError} helperText={users.isError ? users.error.message : 'Search active users by name or email.'} />} />
          <TextField required label="Amount to send" value={sendAmount} onChange={(event) => { setSendAmount(event.target.value); invalidateSearch(); }}
            helperText={sourceCurrency ? sendHint : 'Select the sending currency to see its limits.'}
            error={fieldError === sendHint} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 2 }}>
            <TextField select required label="Send currency" value={sourceCurrency} onChange={(event) => { setSourceCurrency(event.target.value); invalidateSearch(); }} disabled={currencies.isFetching || currencies.isError}>
              {supported.map((currency) => <MenuItem key={currency} value={currency}>{currency}</MenuItem>)}
            </TextField>
            <TextField select required label="Receive currency" value={targetCurrency} onChange={(event) => { setTargetCurrency(event.target.value); invalidateSearch(); }} disabled={currencies.isFetching || currencies.isError}>
              {supported.map((currency) => <MenuItem key={currency} value={currency}>{currency}</MenuItem>)}
            </TextField>
          </Box>
        </Box>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} gap={1.5} sx={{ mt: 2 }}>
          <Typography variant="body2" color="text.secondary">Includes offers that can cover only part of the requested send amount.</Typography>
          <Button type="submit" variant="contained" startIcon={<SearchRoundedIcon />} disabled={currencies.isFetching || currencies.isError || results.isFetching}>Search offers</Button>
        </Stack>
      </Card>
    </Box>

    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', xl: 'minmax(0, 1fr) 350px' }, alignItems: 'start', gap: 2.5 }}>
      <Card component="section" aria-label="Available offers" variant="outlined" sx={{ minWidth: 0 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={1} sx={{ p: 2.5 }}>
          <Box><Typography component="h2" variant="h6">Available offers</Typography>
            <Typography variant="body2" color="text.secondary">Choose up to 20 offers, in the order you want them considered.</Typography></Box>
          {search && <Chip size="small" variant="outlined" label={`Page ${cursorHistory.length + 1}`} />}
        </Stack>
        <Divider />
        {!search && <Typography variant="body2" color="text.secondary" sx={{ p: 3 }}>Enter search details to find offers for the selected user.</Typography>}
        {search && results.isFetching && <Box sx={{ px: 2.5, pt: 2 }}><LoadingStatus label="Loading available offers…" /></Box>}
        {search && results.isError && <Alert severity="error" sx={{ m: 2.5 }} action={<Button size="small" onClick={() => void results.refetch()}>Retry</Button>}>
          Unable to load available offers. {results.error instanceof Error ? results.error.message : ''}
        </Alert>}
        {search && results.isError && cursorHistory.length > 0 && <Box sx={{ px: 2.5, pb: 2 }}><Button onClick={previousPage} disabled={results.isFetching}>Previous page</Button></Box>}
        {search && results.isSuccess && <>
          <TableContainer><Table aria-label="Available marketplace offers" sx={{ minWidth: 650 }} aria-busy={results.isFetching}>
            <TableHead><TableRow sx={(theme) => ({ bgcolor: theme.palette.mode === 'dark' ? '#252f42' : '#f8f9fc' })}>
              <TableCell padding="checkbox">Select</TableCell><TableCell>Offer</TableCell><TableCell>Available to receive</TableCell><TableCell>Rate</TableCell><TableCell>Expires</TableCell>
            </TableRow></TableHead>
            <TableBody>{offers.map((offer) => {
              const chosen = selected.some((item) => item.offerId === offer.offerId);
              return <TableRow key={offer.offerId} hover selected={chosen}>
                <TableCell padding="checkbox"><Checkbox checked={chosen} disabled={results.isFetching || (!chosen && selected.length >= 20)} onChange={() => toggleOffer(offer)} slotProps={{ input: { 'aria-label': `Select offer ${offer.offerId}` } }} /></TableCell>
                <TableCell><Typography variant="body2" fontWeight={650} sx={{ overflowWrap: 'anywhere' }}>{offer.offerId}</Typography><Chip size="small" variant="outlined" label={offer.status === 'OPEN' ? 'Open' : 'Partially filled'} sx={{ mt: 0.5 }} /></TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{offer.remainingAmount} {offer.fromCurrency}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>1 {offer.fromCurrency} = {offer.rate} {offer.toCurrency}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{displayExpiry(offer.expiresAt)}</TableCell>
              </TableRow>;
            })}
              {!offers.length && <TableRow><TableCell colSpan={5} align="center" sx={{ py: 5 }}><Typography fontWeight={650}>No compatible offers found</Typography><Typography variant="body2" color="text.secondary">Try a different amount or currency pair.</Typography></TableCell></TableRow>}
            </TableBody>
          </Table></TableContainer>
          <Stack direction="row" alignItems="center" justifyContent="space-between" gap={1} sx={{ p: 2.5 }}>
            <Button disabled={!cursorHistory.length || results.isFetching} onClick={previousPage}>Previous</Button>
            <Typography variant="body2" color="text.secondary">Availability is a live view.</Typography>
            <Button disabled={!results.data.nextCursor || results.isFetching} onClick={nextPage}>Next</Button>
          </Stack>
        </>}
      </Card>

      <Card component="aside" aria-label="Selected offers" variant="outlined" sx={{ p: 2.5, minWidth: 0 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}><Typography component="h2" variant="h6">Selected offers</Typography><Chip size="small" label={`${selected.length} / 20`} /></Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75, mb: 2 }}>Selections stay until you leave this screen or change the search. Their details reflect when they were selected and may change. The order shown determines how the quote allocates offers.</Typography>
        {!selected.length && <Typography variant="body2" color="text.secondary">Select offers from the list to review them here.</Typography>}
        {selected.map((offer, index) => <Box key={offer.offerId} sx={{ py: 1.5, borderTop: '1px solid', borderColor: 'divider' }}>
          <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
            <Typography variant="body2" fontWeight={700}>Offer {index + 1}</Typography>
            <Stack direction="row" alignItems="center">
              <Tooltip title="Move up"><span><IconButton size="small" aria-label={`Move offer ${offer.offerId} up`} disabled={index === 0} onClick={() => moveOffer(index, -1)}><ArrowUpwardRoundedIcon fontSize="small" /></IconButton></span></Tooltip>
              <Tooltip title="Move down"><span><IconButton size="small" aria-label={`Move offer ${offer.offerId} down`} disabled={index === selected.length - 1} onClick={() => moveOffer(index, 1)}><ArrowDownwardRoundedIcon fontSize="small" /></IconButton></span></Tooltip>
            </Stack>
          </Stack>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere' }}>{offer.offerId}</Typography>
          <Typography variant="body2" sx={{ mt: 0.5 }}>{offer.remainingAmount} {offer.fromCurrency} available when selected</Typography>
          <Typography variant="body2" color="text.secondary">1 {offer.fromCurrency} = {offer.rate} {offer.toCurrency}</Typography>
          <Button size="small" sx={{ ml: -1, mt: 0.5 }} onClick={() => toggleOffer(offer)}>Remove</Button>
        </Box>)}
        {!exchangeMode && <Alert severity="info" sx={{ mt: 2 }}>These selections are not saved. Use Transactions → Exchanges to request a quote and confirm settlement.</Alert>}
        {results.isFetching && <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 1.5 }}><CircularProgress size={14} /><Typography variant="caption" color="text.secondary">Updating availability</Typography></Stack>}
      </Card>
    </Box></Box>
    {exchangeMode && <ExchangePanel search={search} offerIds={selected.map((offer) => offer.offerId)} minorUnits={minorUnits} onLockChange={setExchangeLocked} />}
  </Box>;
}
