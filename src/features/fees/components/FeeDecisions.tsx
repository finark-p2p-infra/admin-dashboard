import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography,
} from '@mui/material';
import type { AdminSession } from '../../session/sessionApi';
import {
  activateFeeConfig, activePredecessor, FeeApiError, findConfiguration, roundingSetting, uncertainFeeWrite,
  type FeeConfiguration, type RoundingSetting,
} from '../api/feesApi';
import { displayFeeValue } from '../feeAmounts';
import { checkAccess, markerKey, readMarker, remember, restoreTarget, retire } from '../feeRecovery';

export interface SettingsProps { session: AdminSession; recheck: () => void }

interface Decision {
  marker: string;
  send: () => Promise<string>;
}

/**
 * Record a PATCH before dispatch and invalidate the associated reads after any outcome.
 * Only an explicit review can release an uncertain decision. Never enqueue offline work.
 */
export function useFeeDecision({ session, recheck }: SettingsProps, action: 'activate' | 'rounding') {
  const name = markerKey(session, action);
  const client = useQueryClient();
  const sending = useRef(false);
  const [pending, setPending] = useState(() => readMarker(name));
  const [notice, setNotice] = useState<{ severity: 'warning' | 'success'; text: string }>();
  const update = useMutation({
    retry: false, networkMode: 'always', gcTime: 0,
    mutationFn: async ({ send }: Decision) => send(),
    onSuccess: (text, { marker }) => {
      try { retire(name, marker); setNotice({ severity: 'success', text }); }
      catch { setPending(marker); }
    },
    onError: (error, { marker }) => {
      checkAccess(error, recheck);
      if (uncertainFeeWrite(error)) { setPending(marker); return; }
      try { retire(name, marker); } catch { setPending(marker); }
      const status = error instanceof FeeApiError ? error.status : undefined;
      const text = status === 409 ? 'The decision is out of date. Review the current settings before trying again.'
        : status === 403 && action === 'activate' ? 'Approval refused. A different authorized administrator must activate the draft.'
        : status === 401 || status === 403 ? 'Access denied. Check your session and permissions.'
        : 'Fee rejected the change. Review the current settings and effective dates.';
      setNotice({ severity: 'warning', text });
    },
    onSettled: async () => {
      await client.invalidateQueries({ queryKey: [action === 'activate' ? 'fee-settings' : 'fee-rounding'] });
      sending.current = false;
    },
  });

  /** A synchronous guard also covers a second click before React has disabled the confirmation. */
  function submit(decision: Decision) {
    if (sending.current || pending) return;
    setNotice(undefined);
    try { remember(name, decision.marker); }
    catch { setNotice({ severity: 'warning', text: 'No request sent. Check this tab’s session storage and reload.' }); return; }
    sending.current = true;
    update.mutate(decision);
  }

  /** Only called after fresh service data has been displayed to this administrator. */
  function acknowledge() {
    if (!pending || update.isPending) return;
    try { retire(name, pending); setPending(null); }
    catch { setNotice({ severity: 'warning', text: 'Check this tab’s storage before continuing.' }); }
  }

  return { submit, pending, acknowledge, busy: update.isPending,
    feedback: notice && <Alert severity={notice.severity} onClose={() => setNotice(undefined)}>{notice.text}</Alert> };
}

/** Confirm the version the administrator saw and require a fresh read after any uncertain update. */
export function RoundingDecision({ setting, ...props }: SettingsProps & { setting?: RoundingSetting }) {
  const change = useFeeDecision(props, 'rounding');
  const [review, setReview] = useState<RoundingSetting>();
  const verb = review?.enabled ? 'Disable' : 'Enable';
  const stale = setting?.version !== review?.version || setting?.enabled !== review?.enabled;
  return <Stack spacing={1.5} mt={2} alignItems="flex-start">
    {change.feedback}
    {change.pending ? <Alert severity="warning">
      A rounding change needs review. Check the latest version, value and administrator above.
      A matching value alone cannot confirm who made the change.
      {setting && !change.busy && <Box><Button size="small" onClick={change.acknowledge}>
        I reviewed version {setting.version}
      </Button></Box>}
    </Alert> : <Button variant="outlined" size="small" disabled={!setting || change.busy}
      onClick={() => setReview(setting)}>
      {change.busy ? 'Checking rounding…' : 'Change rounding'}
    </Button>}
    {review && <Dialog open onClose={() => setReview(undefined)} aria-labelledby="rounding-decision" fullWidth maxWidth="xs">
      <DialogTitle id="rounding-decision">{verb} the rounding charge?</DialogTitle>
      <DialogContent>
        <Typography>Version {review.version} is {review.enabled ? 'enabled' : 'disabled'}. This change affects new quotes only.</Typography>
        {stale && <Alert severity="warning">The setting changed. Cancel and review the latest version.</Alert>}
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setReview(undefined)}>Cancel</Button>
        <Button variant="contained" disabled={stale || change.busy} onClick={() => {
          const choice = { enabled: !review.enabled, expectedVersion: review.version };
          change.submit({ marker: JSON.stringify(choice), send: async () => {
            const saved = await roundingSetting(choice, props.session);
            return 'Rounding updated to version ' + saved.version + '.';
          } });
          setReview(undefined);
        }}>{verb} charge</Button>
      </DialogActions>
    </Dialog>}
  </Stack>;
}

/** Keep the exact instant available and label the displayed time zone during approval. */
function Instant({ value }: { value: string }) {
  return <time dateTime={value} title={value}>{new Date(value).toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit', timeZoneName: 'short',
  })}</time>;
}

/** Describe the precise price and review window without calculating a financial result in the browser. */
function Terms({ rule, title }: { rule: FeeConfiguration; title: string }) {
  return <Box sx={{ p: 2, border: 1, borderColor: 'divider', borderRadius: 2, overflowWrap: 'anywhere' }}>
    <Typography variant="subtitle2">{title} · Version {rule.version}</Typography>
    <Typography variant="h6">{displayFeeValue(rule)}</Typography>
    <Typography variant="body2">
      {rule.minFee == null ? 'No minimum' : 'Minimum ' + rule.minFee + ' ' + rule.currency} ·{' '}
      {rule.maxFee == null ? 'No maximum' : 'Maximum ' + rule.maxFee + ' ' + rule.currency}
    </Typography>
    <Typography variant="body2">From <Instant value={rule.effectiveFrom} /> ·{' '}
      {rule.effectiveTo ? <>Until <Instant value={rule.effectiveTo} /></> : 'No end date'}</Typography>
    <Typography variant="caption" color="text.secondary">{rule.id}</Typography>
  </Box>;
}

const reviewOptions = {
  retry: false, networkMode: 'always', gcTime: 0, refetchOnWindowFocus: false, refetchOnReconnect: false,
} as const;

/** Fetch a fresh predecessor once per confirmation. Never silently substitute a newer selection. */
export function ApprovalDialog({ draft, close, decision, session, recheck }: SettingsProps & {
  draft: FeeConfiguration; close: () => void; decision: ReturnType<typeof useFeeDecision>;
}) {
  const active = useQuery({
    ...reviewOptions, queryKey: ['fee-predecessor', draft.id],
    queryFn: ({ signal }) => activePredecessor(draft, signal),
  });
  useEffect(() => { checkAccess(active.error, recheck); }, [active.error, recheck]);
  const ready = active.isSuccess && !active.isFetching;
  return <Dialog open onClose={close} fullWidth maxWidth="sm" aria-labelledby="approval-heading">
    <DialogTitle id="approval-heading">Activate {draft.type} fee for {draft.currency}?</DialogTitle>
    <DialogContent><Stack spacing={2}>
      <Terms title="Proposed draft" rule={draft} />
      {ready ? active.data ? <Terms title="Active rule to replace" rule={active.data} />
        : <Typography>No active rule exists for this fee type and currency.</Typography>
        : active.isError ? <Alert severity="error">Couldn’t confirm the current rule. Close and review again.</Alert>
        : <Typography role="status">Checking the current rule…</Typography>}
      <Alert severity="info">You cannot activate your own draft. Activation affects new fee decisions and preserves existing quotes.</Alert>
    </Stack></DialogContent>
    <DialogActions>
      <Button onClick={close}>Cancel</Button>
      <Button variant="contained" disabled={!ready || decision.busy || !!decision.pending} onClick={() => {
        if (!ready) return;
        const { type, currency, id } = draft;
        const predecessor = active.data?.id ?? null;
        decision.submit({ marker: JSON.stringify({ type, currency, id }), send: async () => {
          const saved = await activateFeeConfig(draft, session, predecessor);
          return saved.type + ' fee for ' + saved.currency + ' activated at version ' + saved.version + '.';
        } });
        close();
      }}>Activate draft</Button>
    </DialogActions>
  </Dialog>;
}

/** Reconcile a lost PATCH using new reads only. Never reuse the previous approval or infer the actor. */
export function ApprovalRecovery({ raw, acknowledge, recheck }: {
  raw: string; acknowledge: () => void; recheck: () => void;
}) {
  const target = restoreTarget(raw);
  const review = useQuery({
    ...reviewOptions, queryKey: ['fee-recovery', target?.id], enabled: !!target,
    queryFn: async ({ signal }) => {
      if (!target) throw new Error('Missing configuration.');
      const rule = await findConfiguration(target, signal);
      const active = rule.status === 'Active' ? rule : await activePredecessor(rule, signal);
      return { rule, active };
    },
  });
  useEffect(() => { checkAccess(review.error, recheck); }, [review.error, recheck]);
  return <Alert severity="warning">
    <Typography variant="subtitle2">Activation needs review</Typography>
    {!target ? 'Check browser storage and audit records before continuing.'
      : review.isFetching ? 'Checking the draft and current active rule…'
      : review.data && review.isSuccess ? <>
        <Typography variant="body2">{target.type} · {target.currency} · Version {review.data.rule.version} is {review.data.rule.status.toLowerCase()}.
          {' '}{review.data.active ? 'Current active version ' + review.data.active.version + '.' : 'No active rule.'}
          {' '}Check the audit record to identify the approver.</Typography>
        <Button size="small" onClick={acknowledge}>I reviewed the current rules</Button>
      </> : <>Couldn’t verify the decision. <Button onClick={() => void review.refetch()}>Check again</Button></>}
  </Alert>;
}
