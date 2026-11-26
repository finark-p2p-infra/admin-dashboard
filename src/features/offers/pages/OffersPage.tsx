import { useMemo, useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import ArrowForwardRoundedIcon from '@mui/icons-material/ArrowForwardRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import SwapHorizRoundedIcon from '@mui/icons-material/SwapHorizRounded';
import {
  Alert, Avatar, Box, Button, Card, Chip, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, FormControl, InputAdornment, InputLabel, LinearProgress,
  MenuItem, Select, Stack, Table, TableBody, TableCell, TableContainer, TableHead,
  TableRow, TextField, Typography,
} from '@mui/material';

type OfferStatus = 'Open' | 'Partially filled' | 'Fully filled' | 'Expired' | 'Cancelled';
type StatusFilter = 'All' | OfferStatus;

interface SampleOffer {
  id: string;
  user: string;
  userId: string;
  from: string;
  to: string;
  amount: string;
  receive: string;
  rate: string;
  filled: string;
  remaining: string;
  progress: number;
  minMatch: string;
  maxMatch: string;
  status: OfferStatus;
  created: string;
  expires: string;
}

// Illustrative values only; these do not represent records in Offer Service.
const offers: SampleOffer[] = [
  { id: 'OFR-1048', user: 'Amara Okafor', userId: 'USR-1001', from: 'CAD', to: 'NGN', amount: '1,000.00', receive: '1,600,000.00', rate: '1,600.00', filled: '0.00', remaining: '1,000.00', progress: 0, minMatch: '100.00', maxMatch: '1,000.00', status: 'Open', created: 'Nov 25, 2026', expires: 'Dec 2, 2026' },
  { id: 'OFR-1047', user: 'David Mensah', userId: 'USR-1002', from: 'NGN', to: 'CAD', amount: '1,600,000.00', receive: '1,000.00', rate: '0.000625', filled: '640,000.00', remaining: '960,000.00', progress: 40, minMatch: '160,000.00', maxMatch: '1,600,000.00', status: 'Partially filled', created: 'Nov 24, 2026', expires: 'Dec 1, 2026' },
  { id: 'OFR-1046', user: 'Sarah Williams', userId: 'USR-1003', from: 'USD', to: 'NGN', amount: '500.00', receive: '750,000.00', rate: '1,500.00', filled: '500.00', remaining: '0.00', progress: 100, minMatch: '50.00', maxMatch: '500.00', status: 'Fully filled', created: 'Nov 22, 2026', expires: 'Nov 29, 2026' },
  { id: 'OFR-1045', user: 'Tunde Adebayo', userId: 'USR-1004', from: 'GBP', to: 'NGN', amount: '250.00', receive: '500,000.00', rate: '2,000.00', filled: '0.00', remaining: '250.00', progress: 0, minMatch: '50.00', maxMatch: '250.00', status: 'Expired', created: 'Nov 12, 2026', expires: 'Nov 19, 2026' },
  { id: 'OFR-1044', user: 'Chloe Martin', userId: 'USR-1005', from: 'CAD', to: 'USD', amount: '750.00', receive: '540.00', rate: '0.72', filled: '0.00', remaining: '750.00', progress: 0, minMatch: '75.00', maxMatch: '750.00', status: 'Cancelled', created: 'Nov 10, 2026', expires: 'Nov 17, 2026' },
];

const statuses: OfferStatus[] = ['Open', 'Partially filled', 'Fully filled', 'Expired', 'Cancelled'];

/** Present an offer status using accessible theme-aware colors. */
function OfferStatusChip({ status }: { status: OfferStatus }) {
  const color = status === 'Open' ? 'success' : status === 'Partially filled' ? 'warning' : status === 'Fully filled' ? 'primary' : 'default';
  return <Chip size="small" label={status} color={color} variant={status === 'Expired' || status === 'Cancelled' ? 'outlined' : 'filled'} sx={{ fontWeight: 650, whiteSpace: 'nowrap' }} />;
}

/** Display a concise sample count in the operations overview. */
function Metric({ label, value, caption }: { label: string; value: number; caption: string }) {
  return <Card variant="outlined" sx={{ p: 2.25, minWidth: 0 }}>
    <Typography variant="body2" color="text.secondary" fontWeight={600}>{label}</Typography>
    <Typography variant="h5" sx={{ mt: 0.7 }}>{value}</Typography>
    <Typography variant="caption" color="text.secondary">{caption}</Typography>
  </Card>;
}

/** Display one field in the selected sample offer's details. */
function Detail({ label, value }: { label: string; value: string }) {
  return <Stack direction="row" justifyContent="space-between" alignItems="baseline" spacing={2} sx={{ py: 0.85 }}>
    <Typography variant="body2" color="text.secondary">{label}</Typography>
    <Typography variant="body2" fontWeight={650} textAlign="right" sx={{ overflowWrap: 'anywhere' }}>{value}</Typography>
  </Stack>;
}

/** Browse and inspect local example offers without sending requests or changing records. */
export default function OffersPage() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('All');
  const [pair, setPair] = useState('All');
  const [selectedId, setSelectedId] = useState(offers[0].id);
  const [previewOpen, setPreviewOpen] = useState(false);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return offers.filter((offer) => (status === 'All' || offer.status === status)
      && (pair === 'All' || `${offer.from}/${offer.to}` === pair)
      && (!term || [offer.id, offer.user, offer.userId, offer.from, offer.to].some((value) => value.toLowerCase().includes(term))));
  }, [search, status, pair]);
  const selected = filtered.find((offer) => offer.id === selectedId) ?? filtered[0];
  const pairs = Array.from(new Set(offers.map((offer) => `${offer.from}/${offer.to}`)));

  return <Box>
    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" alignItems={{ sm: 'center' }} spacing={2} sx={{ mb: 2.5 }}>
      <Box>
        <Typography variant="h4" component="h1" sx={{ mb: 0.75 }}>Offers</Typography>
        <Typography color="text.secondary">Monitor offers, matching progress, and activity across the platform.</Typography>
      </Box>
      <Button component={RouterLink} to="/offers/new" variant="contained" startIcon={<AddRoundedIcon />} sx={{ alignSelf: { xs: 'flex-start', sm: 'center' }, whiteSpace: 'nowrap' }}>Create offer</Button>
    </Stack>

    <Alert severity="info" sx={{ mb: 2.5 }}>Preview only: the offers and totals on this page are sample data. No Offer Service requests are made.</Alert>

    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'repeat(2, minmax(0, 1fr))', lg: 'repeat(4, minmax(0, 1fr))' }, gap: 2, mb: 2.5 }}>
      <Metric label="All offers" value={offers.length} caption="Sample records" />
      <Metric label="Open" value={offers.filter((offer) => offer.status === 'Open').length} caption="Awaiting a match" />
      <Metric label="Partially filled" value={offers.filter((offer) => offer.status === 'Partially filled').length} caption="Some amount remains" />
      <Metric label="Fully filled" value={offers.filter((offer) => offer.status === 'Fully filled').length} caption="Matched in full" />
    </Box>

    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', xl: 'minmax(0, 1fr) 360px' }, gap: 2.5, alignItems: 'start' }}>
      <Card component="section" aria-label="Offer list" variant="outlined" sx={{ minWidth: 0 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ sm: 'center' }} sx={{ p: 2.5 }}>
          <Box><Typography variant="h6" component="h2">All offers</Typography>
            <Typography variant="body2" color="text.secondary">Select an offer to inspect its details.</Typography></Box>
          <Chip label={`${filtered.length} shown`} size="small" variant="outlined" sx={{ alignSelf: { xs: 'flex-start', sm: 'center' } }} />
        </Stack>
        <Divider />
        <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ p: 2.5 }}>
          <TextField size="small" fullWidth value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search offer ID, user, or currency"
            slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchRoundedIcon color="action" /></InputAdornment> }, htmlInput: { 'aria-label': 'Search sample offers' } }} />
          <FormControl size="small" sx={{ minWidth: { md: 165 } }}>
            <InputLabel id="offer-status-filter">Status</InputLabel>
            <Select labelId="offer-status-filter" label="Status" value={status} onChange={(event) => setStatus(event.target.value as StatusFilter)}>
              <MenuItem value="All">All statuses</MenuItem>{statuses.map((item) => <MenuItem key={item} value={item}>{item}</MenuItem>)}
            </Select>
          </FormControl>
          <FormControl size="small" sx={{ minWidth: { md: 150 } }}>
            <InputLabel id="offer-pair-filter">Currency pair</InputLabel>
            <Select labelId="offer-pair-filter" label="Currency pair" value={pair} onChange={(event) => setPair(event.target.value)}>
              <MenuItem value="All">All pairs</MenuItem>{pairs.map((item) => <MenuItem key={item} value={item}>{item}</MenuItem>)}
            </Select>
          </FormControl>
        </Stack>
        <TableContainer>
          <Table aria-label="Sample offers" sx={{ minWidth: 780 }}>
            <TableHead><TableRow sx={(theme) => ({ bgcolor: theme.palette.mode === 'dark' ? '#252f42' : '#f8f9fc' })}>
              <TableCell>Offer / user</TableCell><TableCell>Exchange</TableCell><TableCell>Matched</TableCell><TableCell>Status</TableCell><TableCell>Created</TableCell><TableCell align="right">Action</TableCell>
            </TableRow></TableHead>
            <TableBody>
              {filtered.map((offer) => <TableRow key={offer.id} hover selected={selected?.id === offer.id} tabIndex={0} aria-label={`Select sample offer ${offer.id}`} aria-selected={selected?.id === offer.id}
                onClick={() => setSelectedId(offer.id)} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); setSelectedId(offer.id); } }}
                sx={(theme) => ({ cursor: 'pointer', '&:focus-visible': { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: '-2px' } })}>
                <TableCell><Typography variant="body2" fontWeight={700}>{offer.id}</Typography><Typography variant="caption" color="text.secondary">{offer.user}</Typography></TableCell>
                <TableCell><Typography variant="body2" fontWeight={700} sx={{ whiteSpace: 'nowrap' }}>{offer.amount} {offer.from}</Typography>
                  <Typography variant="caption" color="text.secondary">for {offer.receive} {offer.to}</Typography></TableCell>
                <TableCell sx={{ minWidth: 115 }}><Typography variant="body2" fontWeight={650}>{offer.progress}%</Typography>
                  <LinearProgress variant="determinate" value={offer.progress} aria-label={`${offer.progress}% matched`} sx={{ mt: 0.7, borderRadius: 1, height: 5 }} /></TableCell>
                <TableCell><OfferStatusChip status={offer.status} /></TableCell><TableCell sx={{ whiteSpace: 'nowrap' }}>{offer.created}</TableCell>
                <TableCell align="right"><Button size="small" aria-label={`View sample offer ${offer.id}`} onClick={(event) => { event.stopPropagation(); setSelectedId(offer.id); }}>View</Button></TableCell>
              </TableRow>)}
              {filtered.length === 0 && <TableRow><TableCell colSpan={6} align="center" sx={{ py: 5 }}><Typography fontWeight={650}>No offers found</Typography><Typography variant="body2" color="text.secondary">Try a different search or filter.</Typography></TableCell></TableRow>}
            </TableBody>
          </Table>
        </TableContainer>
        <Typography variant="body2" color="text.secondary" sx={{ p: 2.5 }} aria-live="polite">Showing {filtered.length} of {offers.length} sample offers</Typography>
      </Card>

      <Card component="aside" aria-label="Selected offer details" variant="outlined" sx={{ p: 2.5, minWidth: 0 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center" spacing={1}>
          <Typography variant="h6" component="h2">Offer details</Typography>{selected && <OfferStatusChip status={selected.status} />}
        </Stack>
        {selected ? <>
          <Stack direction="row" spacing={1.5} alignItems="center" sx={{ my: 2.5 }}>
            <Avatar sx={{ bgcolor: 'primary.light', color: 'primary.dark' }}><SwapHorizRoundedIcon /></Avatar>
            <Box><Typography fontWeight={700}>{selected.from} <ArrowForwardRoundedIcon sx={{ fontSize: 16, verticalAlign: 'middle' }} /> {selected.to}</Typography><Typography variant="body2" color="text.secondary">{selected.id} · {selected.user}</Typography></Box>
          </Stack>
          <Box sx={{ p: 2, bgcolor: 'action.hover', borderRadius: 2, mb: 2 }}>
            <Typography variant="caption" color="text.secondary">Offer amount</Typography>
            <Typography variant="h6">{selected.amount} {selected.from}</Typography>
            <Typography variant="body2" color="text.secondary">Expected {selected.receive} {selected.to} before fees</Typography>
          </Box>
          <Typography variant="subtitle2" fontWeight={700}>Matching progress</Typography>
          <Stack direction="row" justifyContent="space-between" spacing={1} sx={{ mt: 1 }}><Typography variant="body2" color="text.secondary">{selected.filled} {selected.from} matched</Typography><Typography variant="body2" fontWeight={700}>{selected.progress}%</Typography></Stack>
          <LinearProgress variant="determinate" value={selected.progress} aria-label={`${selected.progress}% matched`} sx={{ mt: 1, mb: 1, borderRadius: 1, height: 6 }} />
          <Typography variant="caption" color="text.secondary">{selected.remaining} {selected.from} remaining</Typography>
          <Divider sx={{ my: 2 }} />
          <Detail label="Offer ID" value={selected.id} /><Detail label="User ID" value={selected.userId} />
          <Detail label="Rate" value={`1 ${selected.from} = ${selected.rate} ${selected.to}`} />
          <Detail label="Minimum match" value={`${selected.minMatch} ${selected.from}`} /><Detail label="Maximum match" value={`${selected.maxMatch} ${selected.from}`} />
          <Detail label="Created" value={selected.created} /><Detail label="Expires" value={selected.expires} />
          {(selected.status === 'Open' || selected.status === 'Partially filled') && <Button fullWidth variant="outlined" sx={{ mt: 2 }} onClick={() => setPreviewOpen(true)}>Preview cancel action</Button>}
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1.5 }}>Fee amounts are calculated separately for each participant when the offer is matched.</Typography>
        </> : <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>Select an offer to see its details.</Typography>}
      </Card>
    </Box>

    <Dialog open={previewOpen} onClose={() => setPreviewOpen(false)} fullWidth maxWidth="xs">
      <DialogTitle>Cancel offer preview</DialogTitle><DialogContent>
        <Typography>This is a preview of the cancellation flow for {selected?.id}. No offer will be cancelled or changed.</Typography>
      </DialogContent><DialogActions><Button onClick={() => setPreviewOpen(false)}>Close</Button></DialogActions>
    </Dialog>
  </Box>;
}
