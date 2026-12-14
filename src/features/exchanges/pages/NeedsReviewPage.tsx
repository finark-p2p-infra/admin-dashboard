import { Box, Tab, Tabs, Typography } from '@mui/material';
import { useSearchParams } from 'react-router-dom';
import ExchangeHistoryView from '../components/ExchangeHistoryView';
import OperationsCaseQueue from '../components/OperationsCaseQueue';

type ReviewView = 'cases' | 'history';

/** Keep saved quote links distinct from batch links, even after a confirmation leaves browser storage. */
export default function NeedsReviewPage() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const reference = params.get('batchId') || params.get('quoteId') || '';
  const view: ReviewView = params.get('view') === 'history' || params.has('status') ? 'history' : 'cases';

  /** Switch views while preserving direct case links. */
  function selectView(selected: ReviewView) {
    const next = new URLSearchParams(params);
    if (selected === 'history') {
      next.set('view', 'history');
    } else {
      next.delete('view');
      next.delete('status');
      next.delete('batchId');
      next.delete('quoteId');
    }
    setParams(next);
  }

  /** Move from an original leg in exchange history to its Matching case. */
  function openHistoricalCase(matchId: string) {
    const next = new URLSearchParams(params);
    next.delete('view');
    next.delete('status');
    next.delete('batchId');
    next.delete('quoteId');
    next.delete('offerId');
    next.set('matchId', matchId);
    setParams(next);
  }

  return <Box>
    <Typography variant="h4" component="h1" sx={{ mb: 1.5 }}>Needs Review</Typography>
    <Tabs aria-label="Exchange review views" value={view} onChange={(_, selected: ReviewView) => selectView(selected)}
      sx={{ borderBottom: 1, borderColor: 'divider', mb: 2.5 }}>
      <Tab label="Unresolved cases" value="cases" id="exchange-cases-tab" aria-controls="exchange-cases-panel" />
      <Tab label="Exchange history" value="history" id="exchange-history-tab" aria-controls="exchange-history-panel" />
    </Tabs>
    <Box role="tabpanel" hidden={view !== 'cases'} id="exchange-cases-panel" aria-labelledby="exchange-cases-tab">
      {view === 'cases' && <OperationsCaseQueue key={params.get('offerId') ?? 'all'} />}
    </Box>
    <Box role="tabpanel" hidden={view !== 'history'} id="exchange-history-panel" aria-labelledby="exchange-history-tab">
      {view === 'history' && <ExchangeHistoryView key={`${status}:${reference}`} initialStatus={status} initialReference={reference}
        isQuoteLink={!params.get('batchId') && !!params.get('quoteId')} onOpenCase={openHistoricalCase} />}
    </Box>
  </Box>;
}
