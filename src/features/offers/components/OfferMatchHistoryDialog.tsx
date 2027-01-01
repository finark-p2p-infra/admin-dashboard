import { useId, useState } from 'react';
import { useExchangeRead } from '../../exchanges/ExchangeAccess';
import { rehearsal } from '../../exchanges/api/exchangeRead';
import { useQueries } from '@tanstack/react-query';
import {
  Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Table, TableBody, TableCell,
  TableContainer, TableHead, TableRow, Typography,
} from '@mui/material';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { getUser } from '../../users-wallets/api/usersApi';
import type { UserRecord } from '../../users-wallets/types';
import { listOfferMatches, type Offer } from '../api/offersApi';
import OfferCapacitySummary from './OfferCapacitySummary';

interface OfferMatchHistoryDialogProps {
  offer: Offer;
  formatDate: (value: string) => string;
  onClose: () => void;
}

/** Use a profile name only when the profile belongs to the requested matcher. */
function matcherName(userId: string, profile: UserRecord | undefined): string | undefined {
  if (typeof profile?.id === 'string' && profile.id.toLowerCase() === userId && typeof profile.name === 'string'
      && typeof profile.firstName === 'string' && typeof profile.lastName === 'string') {
    return profile.name.trim() || undefined;
  }
  return undefined;
}

/** Show recorded matcher IDs with completed amounts. Only the rehearsal performs profile lookups. */
export default function OfferMatchHistoryDialog({ offer, formatDate, onClose }: OfferMatchHistoryDialogProps) {
  const titleId = useId();
  const [page, setPage] = useState(0);
  const history = useExchangeRead('capacity', ['offer-match-history', offer.offerId, page],
    signal => listOfferMatches(offer.offerId, page, signal));
  const matches = history.isSuccess ? history.data.content : [];
  const matcherIds = Array.from(new Set(matches.map((match) => match.matcherUserId.toLowerCase())));
  const profiles = useQueries({
    queries: !rehearsal ? [] : matcherIds.map((userId) => ({ queryKey: ['user', userId], queryFn: () => getUser(userId), retry: false })),
  });
  const names = new Map(!rehearsal ? [] : matcherIds.map((userId, index) => {
    const profile = profiles[index];
    return [userId, profile.isPending ? 'Loading…' : matcherName(userId, profile.data) ?? 'Unavailable'];
  }));

  return <Dialog open onClose={onClose} fullWidth maxWidth="lg" aria-labelledby={titleId}>
    <DialogTitle id={titleId}>Offer match history</DialogTitle>
    <DialogContent dividers>
      <Stack spacing={2}>
        <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>Offer {offer.offerId}</Typography>
        <OfferCapacitySummary offer={offer} />
        <Typography variant="subtitle2" component="h3" fontWeight={700}>Completed matches</Typography>
        {history.isPending && <LoadingStatus label="Loading match history…" />}
        {history.isError && <Alert severity="error" action={<Button color="inherit" size="small" disabled={history.isFetching}
          onClick={() => { void history.refetch(); }}>Retry</Button>}>{history.error.message}</Alert>}
        {history.isSuccess && matches.length === 0 && <Typography variant="body2" color="text.secondary">
          {page === 0 ? 'No completed matches for this offer. Pending claims are excluded from this history.' : 'No completed matches on this page.'}
        </Typography>}
        {matches.length > 0 && <TableContainer>
          <Table size="small" aria-label="Completed offer matches" sx={{ minWidth: 680 }}>
            <TableHead><TableRow>
              <TableCell>Matcher ID</TableCell>{rehearsal && <TableCell>Name</TableCell>}<TableCell align="right">Amount used</TableCell>
              <TableCell>Date and time matched</TableCell><TableCell align="right">Exchange amount</TableCell>
            </TableRow></TableHead>
            <TableBody>{matches.map((match) => <TableRow key={match.matchId}>
              <TableCell component="th" scope="row" sx={{ overflowWrap: 'anywhere' }}>{match.matcherUserId}</TableCell>
              {rehearsal && <TableCell>{names.get(match.matcherUserId.toLowerCase())}</TableCell>}
              <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{match.counterAmount} {offer.toCurrency}</TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{formatDate(match.matchedAt)}</TableCell>
              <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{match.matchedAmount} {offer.fromCurrency}</TableCell>
            </TableRow>)}</TableBody>
          </Table>
        </TableContainer>}
        {(page > 0 || (history.data && history.data.totalPages > 1)) && <Stack direction="row" alignItems="center" spacing={1}>
          <Button aria-label="Previous match history page" disabled={page === 0 || history.isFetching}
            onClick={() => setPage(page - 1)}>Previous</Button>
          <Typography variant="body2" aria-live="polite">Page {page + 1}{history.data ? ` of ${Math.max(1, history.data.totalPages)}` : ''}</Typography>
          <Button aria-label="Next match history page" disabled={!history.data || history.data.last || history.isFetching}
            onClick={() => setPage(page + 1)}>Next</Button>
        </Stack>}
      </Stack>
    </DialogContent>
    <DialogActions><Button onClick={onClose}>Close</Button></DialogActions>
  </Dialog>;
}
