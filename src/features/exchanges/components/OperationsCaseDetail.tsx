import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Stack, Typography } from '@mui/material';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import {
  caseAction, getOperationsExchangeCase, OperationsCaseError, submitCaseAction, type CaseAction, type OperationsExchangeCase,
} from '../api/operationsCasesApi';
import {
  caseActionCopy, caseActionNotice, caseDate, confirmedRelease, evidenceLabel, readableCaseCode, recoveryAvailability, recoveryLabel, reservationOutcomeLabel,
} from '../casePresentation';

const auditSize = 10;

/** Observe the original case and issue one confirmed Matching command per operator decision. */
export default function OperationsCaseDetail({ matchId, onClose }: { matchId: string; onClose: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const [auditPage, setAuditPage] = useState(0);
  const startingRecovery = useRef(false);
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['operations-exchange-case', matchId, auditPage],
    queryFn: ({ signal }) => getOperationsExchangeCase(matchId, { auditPage, auditSize }, signal),
    retry: false,
  });
  const mutationKey = ['operations-case-action', matchId];
  const recovery = useMutation({
    mutationKey,
    mutationFn: submitCaseAction,
    networkMode: 'always',
    retry: false,
    /** A lost reply can cover a committed action. Re-read evidence and affected records on every outcome. */
    onSettled: async (_result, _error, { item }) => {
      try {
        const { customerId, batchId, offerId } = item.summary;
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['operations-exchange-case', matchId] }),
          queryClient.invalidateQueries({ queryKey: ['operations-exchange-cases'] }),
          queryClient.invalidateQueries({ queryKey: ['admin-exchanges'] }),
          queryClient.invalidateQueries({ queryKey: ['admin-exchange', batchId] }),
          queryClient.invalidateQueries({ queryKey: ['offers'] }),
          queryClient.invalidateQueries({ queryKey: ['offer-match-history', offerId] }),
          queryClient.invalidateQueries({ queryKey: ['wallet-availability', customerId] }),
          queryClient.invalidateQueries({ queryKey: ['offer-wallets', customerId] }),
          queryClient.invalidateQueries({ queryKey: ['wallet-history', customerId] }),
        ]);
      } finally {
        startingRecovery.current = false;
      }
    },
  });
  const recovering = useIsMutating({ mutationKey, exact: true }) > 0;
  const receipt = recovery.data;
  const notice = receipt && query.data?.actions.reason !== 'EVIDENCE_CONFLICT'
    && caseActionNotice(receipt, query.data?.evidence.recovery);
  const action = query.isSuccess && !query.isFetching ? caseAction(query.data) : null;
  // A stale refresh must not re-offer a command that just completed.
  const confirmed = receipt && ('outcome' in receipt || receipt.recovery.status === 'COMPLETED');
  const available = confirmed && action === recovery.variables?.action ? null : action;

  useEffect(() => {
    heading.current?.focus();
  }, [matchId]);

  /** Keep focus in the case when its audit controls are replaced by loading feedback. */
  function changeAuditPage(page: number) {
    heading.current?.focus();
    setAuditPage(page);
  }

  /** Reject stale confirmations and synchronous double clicks, including a reopened case with a write in flight. */
  function confirmAction(chosen: CaseAction) {
    if (chosen !== available || !query.data || startingRecovery.current || queryClient.isMutating({ mutationKey, exact: true })) return;
    startingRecovery.current = true;
    recovery.mutate({ item: query.data, action: chosen });
  }

  return <Card component="section" aria-labelledby="operations-case-detail-heading" aria-busy={query.isFetching || recovering}
    variant="outlined" sx={{ p: 2.5, minWidth: 0 }}>
    <Stack spacing={2}>
      <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={1} sx={{ flexWrap: 'wrap' }}>
        <Box sx={{ minWidth: 0 }}>
          <Typography id="operations-case-detail-heading" ref={heading} tabIndex={-1} component="h2" variant="h6">Case details</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>Match {matchId}</Typography>
        </Box>
        <Stack direction="row" spacing={1} sx={{ pt: 0.25 }}>
          <Button size="small" variant="outlined" disabled={query.isFetching || recovering} onClick={() => void query.refetch()}>Refresh evidence</Button>
          <Button size="small" aria-label="Close case details" onClick={onClose}>Close</Button>
        </Stack>
      </Stack>
      {query.isFetching && <LoadingStatus label="Reading case evidence…" />}
      {recovering && !query.isFetching && <LoadingStatus label="Confirming case action…" />}
      {notice && receipt && <Alert severity={notice.severity} role="status">
        {notice.message}
        <Reference id={receipt.correlationId} />
      </Alert>}
      {recovery.isError && <Alert severity="error">
        {recovery.error instanceof OperationsCaseError ? recovery.error.message : 'Unable to confirm this action. Refresh evidence.'}
        <Reference id={recovery.error instanceof OperationsCaseError ? recovery.error.correlationId : matchId} />
      </Alert>}
      {query.isError && <Alert severity="error"
        action={<Button color="inherit" disabled={recovering} onClick={() => void query.refetch()}>Retry</Button>}>
        {query.error instanceof OperationsCaseError ? query.error.message : 'Unable to load the case.'}
        <Reference id={query.error instanceof OperationsCaseError ? query.error.correlationId : matchId} />
      </Alert>}
      {query.isSuccess && !query.isFetching && <>
        <CaseEvidence key={query.data.correlationId} item={query.data} action={available} onConfirm={confirmAction} recovering={recovering} />
        <Divider />
        <CaseAudit audit={query.data.audit} onPage={changeAuditPage} />
      </>}
    </Stack>
  </Card>;
}

/** Keep long trace IDs readable on narrow displays. */
function Reference({ id }: { id: string }) {
  return <Typography variant="caption" display="block" sx={{ overflowWrap: 'anywhere' }}>Reference {id}</Typography>;
}

/** Present the precise action and principals from one read. Refreshing evidence discards the open confirmation. */
function CaseEvidence({ item, action, onConfirm, recovering }: {
  item: OperationsExchangeCase; action: CaseAction | null; onConfirm: (action: CaseAction) => void; recovering: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const copy = action && caseActionCopy(action, item.evidence.recovery?.status);
  const { summary, evidence } = item;
  // A concurrent state change can make the receipt inconsistent with the case projection.
  const recovery = item.actions.reason === 'EVIDENCE_CONFLICT' ? null : evidence.recovery;
  const released = confirmedRelease(recovery);
  return <>
    <Box component="section" aria-labelledby="operations-case-reference-title">
      <Typography id="operations-case-reference-title" variant="subtitle1" component="h3" fontWeight={700}>Original exchange</Typography>
      <CaseFields fields={[
        ['Path', summary.path === 'QUOTED' ? 'Quoted exchange' : 'Manual batch'],
        ['Matching status', readableCaseCode(evidence.matchingStatus)],
        ['Batch ID', summary.batchId],
        ['Transaction ID', evidence.transactionId ?? 'Unavailable'],
        ['Customer ID', summary.customerId],
        ['Offer ID', evidence.offerId],
        ['Source principal', evidence.sourceAmount + ' ' + summary.sourceCurrency],
        ['Target principal', evidence.targetAmount + ' ' + summary.targetCurrency],
        ['Opened', caseDate(summary.openedAt)],
        ...(summary.heldAt ? [['Held since', caseDate(summary.heldAt)] as const] : []),
        ...(summary.dispatchStartedAt ? [['Dispatch started', caseDate(summary.dispatchStartedAt)] as const] : []),
        ...(evidence.operationPhase ? [['Operation phase', readableCaseCode(evidence.operationPhase)] as const] : []),
        ...(summary.holdReason ? [['Hold reason', readableCaseCode(summary.holdReason)] as const] : []),
      ]} />
    </Box>

    <Divider />
    <Box component="section" aria-labelledby="operations-case-recovery-title">
      <Typography id="operations-case-recovery-title" variant="subtitle1" component="h3" fontWeight={700}>Recovery</Typography>
      {recovery && <Chip variant="outlined" size="small" sx={{ mt: 0.75 }} label={recoveryLabel(recovery.status)}
        color={recovery.status === 'COMPLETED' ? 'success' : 'warning'} />}
      {recovery?.status !== 'COMPLETED' && <Typography variant="body2" sx={{ mt: 0.75 }}>
        {recoveryAvailability(item)}
      </Typography>}
      {recovery && <CaseFields fields={[
        ['Recovery ID', recovery.recoveryId],
        ['Updated', caseDate(recovery.updatedAt)],
        ...(recovery.status !== 'COMPLETED' ? [['Step', readableCaseCode(recovery.status)] as const] : []),
        ...(recovery?.offerOutcome ? [['Offer outcome', readableCaseCode(recovery.offerOutcome)] as const] : []),
        ...(recovery?.reservationOutcome ? [['Reservation outcome', reservationOutcomeLabel(recovery.reservationOutcome)] as const] : []),
        ...(recovery?.reason ? [['Reason', readableCaseCode(recovery.reason)] as const] : []),
        ...(released ? [['Confirmed release', released] as const] : []),
      ]} />}
      {(!action || recovery) && recovery?.status !== 'COMPLETED' && <Reference id={item.correlationId} />}
      {action && copy && <>
        <Button size="small" variant="contained" onClick={() => setConfirming(true)} disabled={recovering} sx={{ mt: 1 }}>
          {copy.label}
        </Button>
        <Dialog open={confirming} onClose={() => setConfirming(false)} fullWidth maxWidth="sm"
          aria-labelledby="case-action-title" aria-describedby="case-action-effect">
          <DialogTitle id="case-action-title">{copy.label}?</DialogTitle>
          <DialogContent>
            <Typography id="case-action-effect" variant="body2" sx={{ mb: 2 }}>{copy.effect}</Typography>
            <CaseFields fields={[
              ['Match ID', summary.matchId],
              ['Matcher ID', summary.customerId],
              ['Matcher principal', evidence.sourceAmount + ' ' + summary.sourceCurrency],
              ['Offer principal', evidence.targetAmount + ' ' + summary.targetCurrency],
              ['Offer ID', summary.offerId],
              ...(evidence.transactionId ? [['Transaction ID', evidence.transactionId] as const] : []),
            ]} />
          </DialogContent>
          <DialogActions>
            <Button autoFocus onClick={() => setConfirming(false)}>Cancel</Button>
            <Button variant="contained" disabled={recovering} onClick={() => { setConfirming(false); onConfirm(action); }}>
              Confirm {action === 'REVIEW_DISPATCH' ? 'review' : action === 'STOP_SETTLEMENT' ? 'stop'
                : action === 'RECONCILE_SETTLEMENT' ? 'reconciliation' : 'recovery'}
            </Button>
          </DialogActions>
        </Dialog>
      </>}
    </Box>

    <Divider />
    <Box component="section" aria-labelledby="operations-case-evidence-title">
      <Typography id="operations-case-evidence-title" variant="subtitle1" component="h3" fontWeight={700}>Current settlement evidence</Typography>
      <Chip variant="outlined" size="small" sx={{ mt: 0.75 }} label={item.actions.reason === 'STOPPED_BEFORE_DISPATCH'
        ? 'Stopped before dispatch' : evidenceLabel(evidence.settlementOutcome)}
        color={evidence.settlementOutcome === 'SETTLED' ? 'success' : evidence.settlementOutcome === 'UNKNOWN' ? 'warning' : 'default'} />
      {summary.lastRecordedEvidence && <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>
        Last recorded evidence · {evidenceLabel(summary.lastRecordedEvidence.outcome)} · {caseDate(summary.lastRecordedEvidence.recordedAt)}
      </Typography>}
      <Typography variant="body2" sx={{ mt: 1.25 }} fontWeight={700}>Participant fees</Typography>
      {evidence.fees.length === 0 ? <Typography variant="body2" color="text.secondary">
        {action === 'COMPENSATE' ? 'No fees retained.' : 'Fee evidence unavailable.'}
      </Typography> :
        <Stack component="ul" spacing={1} sx={{ listStyle: 'none', p: 0, m: 0, mt: 0.75 }}>
          {evidence.fees.map(fee => <Box component="li" key={fee.feeCalculationId} sx={{ overflowWrap: 'anywhere' }}>
            <Typography variant="body2">Participant {fee.userId} · {readableCaseCode(fee.deductionSource)}</Typography>
            <Typography variant="body2">Locked {fee.lockedAmount} {fee.currency} · Charged {fee.chargedAmount === null ? 'Unavailable' : fee.chargedAmount + ' ' + fee.currency}</Typography>
            <Typography variant="caption" color="text.secondary" display="block">Fee snapshot {fee.feeCalculationId}</Typography>
            {fee.debitLedgerEntryId && <Typography variant="caption" color="text.secondary" display="block">Wallet debit {fee.debitLedgerEntryId}</Typography>}
            {fee.revenueEntryId && <Typography variant="caption" color="text.secondary" display="block">Revenue entry {fee.revenueEntryId}</Typography>}
          </Box>)}
        </Stack>}
    </Box>
  </>;
}

/** Keep related labels and values paired at narrow or wide dashboard widths. */
function CaseFields({ fields }: { fields: readonly (readonly [string, string])[] }) {
  return <Box component="dl" sx={{ m: 0, mt: 0.75, display: 'grid', gap: 0.75, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' } }}>
    {fields.map(([label, value]) => <Box key={label} sx={{ minWidth: 0 }}>
      <Typography component="dt" variant="caption" color="text.secondary">{label}</Typography>
      <Typography component="dd" variant="body2" sx={{ m: 0, overflowWrap: 'anywhere' }}>{value}</Typography>
    </Box>)}
  </Box>;
}

/** Show a bounded audit page and leave the original activity records intact. */
function CaseAudit({ audit, onPage }: { audit: OperationsExchangeCase['audit']; onPage: (page: number) => void }) {
  return <Box component="section" aria-labelledby="operations-case-audit-title">
    <Typography id="operations-case-audit-title" variant="subtitle1" component="h3" fontWeight={700}>Case history</Typography>
    {audit.items.length === 0
      ? <Typography variant="body2" color="text.secondary" sx={{ mt: 0.75 }}>No audit records on this page.</Typography>
      : <Stack component="ul" divider={<Divider />} spacing={1.25} sx={{ listStyle: 'none', px: 0, my: 1 }}>
        {audit.items.map(entry => <Box component="li" key={entry.id} sx={{ overflowWrap: 'anywhere' }}>
          <Stack direction="row" alignItems="center" spacing={1} sx={{ flexWrap: 'wrap' }}>
            <Typography variant="body2" fontWeight={700}>{entry.action === 'INVESTIGATE' ? 'Investigation' : 'Recovery attempt'}</Typography>
            <Chip variant="outlined" size="small" label={readableCaseCode(entry.decision)} />
          </Stack>
          <Typography variant="body2">{readableCaseCode(entry.actorRole)} · {entry.actorId}</Typography>
          <Typography variant="caption" component="div" color="text.secondary">
            Started <time dateTime={entry.startedAt}>{caseDate(entry.startedAt)}</time>
            {entry.finishedAt && <> · Finished <time dateTime={entry.finishedAt}>{caseDate(entry.finishedAt)}</time></>}
          </Typography>
          {entry.evidenceOutcome && <Typography variant="body2">
            Evidence · {evidenceLabel(entry.evidenceOutcome)}
            {entry.evidenceAt && <> · <time dateTime={entry.evidenceAt}>{caseDate(entry.evidenceAt)}</time></>}
          </Typography>}
          <Typography variant="body2">
            {readableCaseCode(entry.beforeState)}
            {entry.afterState && entry.afterState !== entry.beforeState && <> → {readableCaseCode(entry.afterState)}</>}
            {entry.reason && <> · {readableCaseCode(entry.reason)}</>}
          </Typography>
        </Box>)}
      </Stack>}
    {(audit.page > 0 || audit.hasNext) && <Stack direction="row" alignItems="center" spacing={1} sx={{ mt: 1 }}>
      <Button size="small" aria-label="Previous audit page" disabled={audit.page === 0} onClick={() => onPage(audit.page - 1)}>Previous</Button>
      <Typography variant="body2" aria-live="polite">Page {audit.page + 1}</Typography>
      <Button size="small" aria-label="Next audit page" disabled={!audit.hasNext} onClick={() => onPage(audit.page + 1)}>Next</Button>
    </Stack>}
  </Box>;
}
