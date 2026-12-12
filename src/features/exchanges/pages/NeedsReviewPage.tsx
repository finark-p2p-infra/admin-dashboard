import { Box, Tab, Tabs, Typography } from '@mui/material';
import { useSearchParams } from 'react-router-dom';
import ExchangeHistoryView from '../components/ExchangeHistoryView';
import OperationsCaseQueue from '../components/OperationsCaseQueue';
import SavedExchangeConfirmations from '../components/SavedExchangeConfirmations';

type ReviewView = 'cases' | 'history';

/** Open the operations queue with saved confirmations and support direct links to exchange history. */
export default function NeedsReviewPage() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const batchId = params.get('batchId') ?? '';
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
    }
    setParams(next);
  }

  /** Move from an original leg in exchange history to its Matching case. */
  function openHistoricalCase(matchId: string) {
    const next = new URLSearchParams(params);
    next.delete('view');
    next.delete('status');
    next.delete('batchId');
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
      {view === 'cases' && <><SavedExchangeConfirmations /><OperationsCaseQueue /></>}
    </Box>
    <Box role="tabpanel" hidden={view !== 'history'} id="exchange-history-panel" aria-labelledby="exchange-history-tab">
      {view === 'history' && <ExchangeHistoryView key={`${status}:${batchId}`} initialStatus={status} initialBatchId={batchId}
        onOpenCase={openHistoricalCase} />}
    </Box>
  </Box>;
}
