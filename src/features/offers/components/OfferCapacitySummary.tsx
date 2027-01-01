import { useExchangePermission, useExchangeRead } from '../../exchanges/ExchangeAccess';
import { rehearsal } from '../../exchanges/api/exchangeRead';
import { useQueryClient } from '@tanstack/react-query';
import { Link as RouterLink } from 'react-router-dom';
import { Alert, Box, Button, Link, Stack, Typography } from '@mui/material';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import { getOfferCapacity, isPositiveDecimal, type Offer } from '../api/offersApi';

/** Show the recorded capacity, including any unclaimed funds that no longer support a match. */
export default function OfferCapacitySummary({ offer }: { offer: Offer }) {
  const client = useQueryClient();
  const canReview = useExchangePermission('cases');
  const capacity = useExchangeRead('capacity', ['offer-match-history', offer.offerId, 'capacity', offer.status,
    offer.fromCurrency, offer.filledAmount, offer.remainingAmount], signal => getOfferCapacity(offer, signal));

  /** Reload both sides of the comparison if a claim changed since the offers page loaded. */
  function refresh() {
    void client.invalidateQueries({ queryKey: ['offers'] });
    void client.invalidateQueries({ queryKey: ['offer-match-history', offer.offerId] });
  }

  const data = capacity.isSuccess && !capacity.isFetching ? capacity.data : undefined;
  const belowMinimum = data && (data.status === 'PARTIALLY_FILLED' || data.status === 'OPEN')
    && isPositiveDecimal(data.remainingAmount) && !isPositiveDecimal(data.availableAmount);
  const reviewLink = canReview && <Link component={RouterLink} to={`/transactions/review?offerId=${encodeURIComponent(offer.offerId)}`}>
    Check Needs Review for this offer
  </Link>;
  return <Stack spacing={1}>
    <Stack direction="row" justifyContent="space-between" alignItems="center">
      <Typography variant="subtitle2" component="h3" fontWeight={700}>Offer capacity</Typography>
      <Button size="small" aria-label="Refresh offer capacity" disabled={capacity.isFetching} onClick={refresh}>Refresh</Button>
    </Stack>
    {(capacity.isPending || capacity.isFetching) && <LoadingStatus label="Loading offer capacity…" />}
    {capacity.isError && !capacity.isFetching && <Alert severity="warning">
      Capacity unavailable. Refresh the offer to check the latest totals. {reviewLink}
    </Alert>}
    {data && <>
      <Box component="dl" sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 135px), 1fr))',
        gap: 1.5, m: 0 }}>
        {[
          ['Claimed', data.claimedAmount], ['Settled', data.settledAmount], ['Pending', data.pendingAmount],
          ['Available to match', data.availableAmount],
          ...(belowMinimum || data.status === 'CANCELLED' || data.status === 'EXPIRED' ? [['Unclaimed', data.remainingAmount]] : []),
        ].map(([label, amount]) => <Box key={label}>
          <Typography component="dt" variant="caption" color="text.secondary">{label}</Typography>
          <Typography component="dd" variant="body2" fontWeight={650} sx={{ m: 0, overflowWrap: 'anywhere' }}>
            {amount} {data.currency}
          </Typography>
        </Box>)}
      </Box>
      {belowMinimum && <Typography variant="body2" color="text.secondary">
        The unclaimed amount cannot meet the minimum in both currencies. It stays reserved.{rehearsal && ' After cancellation or expiry, check Fund recovery.'}
      </Typography>}
      {isPositiveDecimal(data.pendingAmount) && <Typography variant="body2" color="text.secondary">
        Pending claims have no completed match yet. This amount is unavailable for new matches. {reviewLink}
      </Typography>}
    </>}
  </Stack>;
}
