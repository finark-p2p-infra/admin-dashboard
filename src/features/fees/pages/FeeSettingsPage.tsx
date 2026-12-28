import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { AddRounded, ExpandMoreRounded, LockOutlined } from '@mui/icons-material';
import {
  Accordion, AccordionDetails, AccordionSummary, Alert, Box, Button, Card, Chip, Divider, MenuItem,
  Stack, TablePagination, TextField, Typography,
} from '@mui/material';
import LoadingStatus from '../../../shared/components/LoadingStatus';
import {
  activationRestriction, FeeApiError, feeActivatePermission, feeConfigPermission, feeCreatePermission, feePreviewPermission,
  feeRoundingPermission, feeTypes, feeUpdatePermission, listFeeConfigs, readRoundingSetting,
  type FeeConfigFilters, type FeeConfiguration,
} from '../api/feesApi';
import { displayFeeValue, feeAmountCurrency } from '../feeAmounts';
import {
  ApprovalDialog, ApprovalRecovery, RoundingDecision, useFeeDecision, type SettingsProps,
} from '../components/FeeDecisions';
import { markerKey, readMarker } from '../feeRecovery';

// Keep the date picker and editor out of the initial read-only workspace.
const FeeDraftEditor = lazy(() => import('./FeeDraftEditor'));

const readOptions = {
  retry: false, gcTime: 0, networkMode: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false,
} as const;
const padding = { xs: 2, md: 2.5 };

/** Show only a completed read. Ask the session gate to retire withdrawn grants without retrying a refusal. */
function ReadResult<T>({ query, label, recheck, children }: {
  query: UseQueryResult<T>; label: string; recheck: () => void; children: (data: T) => ReactNode;
}) {
  const status = query.error instanceof FeeApiError ? query.error.status : undefined;
  const denied = status === 401 || status === 403;
  useEffect(() => {
    if (denied) recheck();
  }, [denied, recheck]);

  if (query.isFetching || query.isPending) return <LoadingStatus label={`Loading ${label}…`} />;
  if (denied) return <Alert severity="warning">
    {status === 401 ? 'Sign in again to view these settings.' : `You don’t have permission to view ${label}.`}
  </Alert>;
  if (query.isError) return (
    <Alert severity="error" action={<Button color="inherit" onClick={() => void query.refetch()}>Retry</Button>}>
      {status === 400 ? 'Check the selected filters and try again.' : `Couldn’t load ${label}. Try again shortly.`}
    </Alert>
  );
  return children(query.data);
}

/** Retain the original instant and expose the browser's local time zone for administrators. */
function Timestamp({ value }: { value: string }) {
  return <time dateTime={value} title={value}>{new Date(value).toLocaleString(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
  })}</time>;
}

/** Show the recorded policy and actor without assuming a value while the read is unavailable. */
function RoundingPolicy({ session, recheck }: SettingsProps) {
  const query = useQuery({
    ...readOptions, queryKey: ['fee-rounding'], queryFn: ({ signal }) => readRoundingSetting(signal),
  });
  return (
    <Card variant="outlined" component="section" aria-labelledby="rounding-title" sx={{ p: padding }}>
      <Stack direction="row" alignItems="center" useFlexGap flexWrap="wrap" gap={1.5} mb={1}>
        <Typography id="rounding-title" variant="h6" component="h2">Rounding charge</Typography>
        {query.isSuccess && !query.isFetching && (
          <Chip size="small" color={query.data.enabled ? 'success' : 'default'}
            label={query.data.enabled ? 'Enabled' : 'Disabled'} />
        )}
      </Stack>
      <ReadResult query={query} label="the rounding policy" recheck={recheck}>
        {policy => (
          <Stack direction={{ xs: 'column', lg: 'row' }} gap={2} justifyContent="space-between">
            <Typography variant="body2" color="text.secondary" sx={{ maxWidth: 500 }}>
              {policy.enabled
                ? 'For new “Use remaining budget” quotes, Finark collects the eligible remainder after all matches settle.'
                : 'For new “Use remaining budget” quotes, Finark leaves the rounding remainder uncollected.'}
            </Typography>
            <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <Typography variant="body2">Version {policy.version} · <Timestamp value={policy.changedAt} /></Typography>
              <Typography variant="body2" color="text.secondary">
                {policy.changedBy ? `Changed by ${policy.changedBy}` : 'Initial setting'}
              </Typography>
            </Box>
          </Stack>
        )}
      </ReadResult>
      {session.permissions.includes(feeUpdatePermission) && <RoundingDecision session={session} recheck={recheck}
        setting={query.isSuccess && !query.isFetching ? query.data : undefined} />}
    </Card>
  );
}

/** Expand one rule in place. Render the service's exact decimal strings, including zero and optional bounds. */
function Rule({ rule, approve }: { rule: FeeConfiguration; approve?: () => void }) {
  const fields = [
    ['Minimum', rule.minFee == null ? 'No minimum' : `${rule.minFee} ${feeAmountCurrency(rule)}`],
    ['Maximum', rule.maxFee == null ? 'No maximum' : `${rule.maxFee} ${feeAmountCurrency(rule)}`],
    ['Fee currency', rule.feeCurrency ?? 'Not recorded'],
    ['Collection', rule.collection ?? 'Not recorded'],
    ['Effective from', rule.effectiveFrom],
    ['Effective to', rule.effectiveTo ?? 'No end date'],
    ['Configuration ID', rule.id],
  ];
  return (
    <Accordion disableGutters elevation={0} square slotProps={{ transition: { unmountOnExit: true } }}
      sx={{ borderTop: 1, borderColor: 'divider', '&::before': { display: 'none' } }}>
      <AccordionSummary expandIcon={<ExpandMoreRounded />} sx={{ px: { xs: 0.5, md: 1.5 } }}
        id={`rule-${rule.id}`} aria-controls={`details-${rule.id}`}>
        <Box sx={{ display: 'grid', width: '100%', pr: 1, gap: 1.5, alignItems: 'center',
          gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', md: '1.2fr 1fr 1.5fr 100px' } }}>
          <Box>
            <Typography variant="body2" fontWeight={700}>{rule.type} · {rule.currency}</Typography>
            <Typography variant="caption" color="text.secondary">Version {rule.version}</Typography>
          </Box>
          <Box sx={{ fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
            <Typography variant="body2" fontWeight={650}>
              {displayFeeValue(rule)}
            </Typography>
            <Typography variant="caption" color="text.secondary">{rule.method}</Typography>
          </Box>
          <Box>
            <Typography variant="body2"><Timestamp value={rule.effectiveFrom} /></Typography>
            <Typography variant="caption" color="text.secondary">Effective from</Typography>
          </Box>
          <Chip size="small" variant="outlined" label={rule.status} sx={{ justifySelf: 'start' }}
            color={rule.status === 'Active' ? 'success' : 'default'} />
        </Box>
      </AccordionSummary>
      <AccordionDetails sx={{ px: padding, py: 2, bgcolor: 'background.default' }}>
        <Box component="dl" sx={{ m: 0, display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))' }}>
          {fields.map(([label, value]) => <Box key={label}>
            <Typography component="dt" variant="caption" color="text.secondary">{label}</Typography>
            <Typography component="dd" variant="body2" sx={{ m: 0, overflowWrap: 'anywhere' }}>{value}</Typography>
          </Box>)}
        </Box>
        {approve && rule.status === 'Draft' && !activationRestriction(rule) &&
          <Button sx={{ mt: 2 }} variant="outlined" onClick={approve}>Review activation</Button>}
      </AccordionDetails>
    </Accordion>
  );
}

const filterOptions = [
  ['feeType', 'Fee type', feeTypes],
  ['calculationMethod', 'Method', ['Flat', 'Percentage']],
  ['status', 'Status', ['Active', 'Draft', 'Inactive']],
] as const;

/** Apply each filter on the server and start at the first page. A partial currency never submits a read. */
function Configurations({ session, recheck }: SettingsProps) {
  const [review, setReview] = useState<FeeConfiguration>();
  const decision = useFeeDecision({ session, recheck }, 'activate');
  const canActivate = session.permissions.includes(feeActivatePermission);
  const [filters, setFilters] = useState<FeeConfigFilters>({});
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(20);
  const valid = !filters.currency || /^[A-Z]{3}$/.test(filters.currency);
  const query = useQuery({
    ...readOptions, queryKey: ['fee-settings', filters, page, size], enabled: valid,
    queryFn: ({ signal }) => listFeeConfigs({ ...filters, page, size }, signal),
  });

  /** Drop the previous result whenever an operator changes or clears one of the filters. */
  function filter(name: typeof filterOptions[number][0] | 'currency', value: string) {
    setPage(0);
    setFilters(current => ({ ...current, [name]: value || undefined }));
  }

  return (
    <Card variant="outlined" component="section" aria-labelledby="configs-title">
      <Stack sx={{ p: padding }} spacing={2}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" gap={1}>
          <Typography id="configs-title" variant="h6" component="h2">Fee configurations</Typography>
          <Button size="small" disabled={!Object.values(filters).some(Boolean)}
            onClick={() => { setFilters({}); setPage(0); }}>Clear filters</Button>
        </Stack>
        <Box sx={{ display: 'grid', gap: 1.5,
          gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(4, minmax(0, 1fr))' } }}>
          {filterOptions.map(([name, label, options]) => (
            <TextField key={name} label={label} size="small" select value={filters[name] ?? ''}
              slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
              onChange={event => filter(name, event.target.value)}>
              <MenuItem value="">All</MenuItem>
              {options.map(option => <MenuItem key={option} value={option}>{option}</MenuItem>)}
            </TextField>
          ))}
          <TextField size="small" label="Currency" placeholder="All" autoComplete="off"
            slotProps={{ inputLabel: { shrink: true }, htmlInput: { maxLength: 3 } }}
            value={filters.currency ?? ''} onChange={event => filter('currency', event.target.value.trim().toUpperCase())}
            helperText={valid ? undefined : 'Enter a three-letter code, such as CAD.'} />
        </Box>
        {canActivate && <>
          {decision.feedback}
          {decision.busy && <LoadingStatus label="Checking activation…" />}
          {decision.pending && !decision.busy && <ApprovalRecovery raw={decision.pending}
            acknowledge={decision.acknowledge} recheck={recheck} />}
          {review && <ApprovalDialog draft={review} decision={decision} close={() => setReview(undefined)}
            session={session} recheck={recheck} />}
        </>}
        {valid && <ReadResult query={query} label="fee configurations" recheck={recheck}>
          {result => (
            <Box>
              {result.content.length === 0
                ? <Typography role="status" color="text.secondary">No fee configurations match these filters.</Typography>
                : result.content.map(rule => <Rule key={rule.id} rule={rule}
                  approve={canActivate && !decision.busy && !decision.pending ? () => setReview(rule) : undefined} />)}
              {(result.totalElements > 0 || page > 0) && <>
                <Divider />
                <TablePagination component="div" count={result.totalElements} page={page} rowsPerPage={size}
                  rowsPerPageOptions={[10, 20, 50]} onPageChange={(_, next) => setPage(next)}
                  onRowsPerPageChange={event => { setSize(Number(event.target.value)); setPage(0); }}
                  sx={{ '& .MuiToolbar-root': { px: 0, flexWrap: 'wrap', justifyContent: 'flex-end' } }} />
              </>}
            </Box>
          )}
        </ReadResult>}
      </Stack>
    </Card>
  );
}

/** Mount each query only for its exact session grant. The surrounding QueryScope retires on identity changes. */
export default function FeeSettingsPage({ session, recheck }: SettingsProps) {
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState<FeeConfiguration>();
  /** Match only exact grants from the current account. */
  const has = (code: string) => session.permissions.includes(code);
  const canEdit = has(feeCreatePermission) || has(feePreviewPermission);
  const readOnly = !canEdit && !(has(feeActivatePermission) && has(feeConfigPermission))
    && !(has(feeUpdatePermission) && has(feeRoundingPermission));
  if (editing && canEdit) {
    return <Suspense fallback={<LoadingStatus label="Loading fee editor…" />}>
      <FeeDraftEditor session={session} recheck={recheck} close={rule => {
        setSaved(rule);
        setEditing(false);
      }} />
    </Suspense>;
  }
  const pending = canEdit && has(feeCreatePermission) && readMarker(markerKey(session, 'create'));
  return (
    <Stack spacing={2.5} sx={{ maxWidth: 1240 }}>
      <Stack direction="row" useFlexGap flexWrap="wrap" gap={1.5} alignItems="center">
        <Typography variant="h4" component="h1">Fee settings</Typography>
        {readOnly && <Chip size="small" icon={<LockOutlined />} label="Read only" variant="outlined" />}
        {canEdit && <Button sx={{ ml: 'auto' }} variant="contained" startIcon={pending ? undefined : <AddRounded />}
          onClick={() => setEditing(true)}>
          {pending ? 'Review pending draft' : has(feeCreatePermission) ? 'Create fee configuration' : 'Preview fee'}
        </Button>}
      </Stack>
      {pending && <Alert severity="warning">A draft needs review. Check the recorded terms before retrying.</Alert>}
      {saved && <Alert severity="success" onClose={() => setSaved(undefined)}>
        Draft receipt confirmed for {saved.type} · {saved.currency} · Version {saved.version}. The receipt confirms creation only.
      </Alert>}
      {has(feeRoundingPermission) && <RoundingPolicy session={session} recheck={recheck} />}
      {has(feeConfigPermission) && <Configurations session={session} recheck={recheck} />}
    </Stack>
  );
}
