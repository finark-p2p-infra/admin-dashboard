import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { alpha, Box, Button, IconButton, InputAdornment, Popover, Stack, TextField, Typography } from '@mui/material';
import LocalTimePicker from './LocalTimePicker';

interface DateTimeFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  helperText?: string;
  error?: boolean;
  required?: boolean;
  disabled?: boolean;
  size?: 'small' | 'medium';
}

const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
const dayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' });
const displayFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

/** Represent a calendar day in local time without converting it to UTC. */
function dateKey(date: Date): string {
  return `${String(date.getFullYear()).padStart(4, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Return the first day of a calendar month for paging and grid layout. */
function monthStart(date: Date, offset = 0): Date {
  return new Date(date.getFullYear(), date.getMonth() + offset, 1);
}

/** Parse a local form value, or return null for an empty or invalid value. */
function parseLocal(value: string): Date | null {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/** Move by whole months, keeping the day of month where the destination allows it. */
function shiftMonth(date: Date, offset: number): Date {
  const start = monthStart(date, offset);
  const last = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  return new Date(start.getFullYear(), start.getMonth(), Math.min(date.getDate(), last));
}

/** Edit a local date and time as a draft so dismissing the picker preserves the field value. */
export default function DateTimeField({ label, value, onChange, helperText, error, required, disabled, size }: DateTimeFieldProps) {
  const dialogId = useId();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [draftDay, setDraftDay] = useState<Date | null>(null);
  const [draftTime, setDraftTime] = useState('12:00');
  const [panel, setPanel] = useState<'Date' | 'Time'>('Date');
  const [focusedDay, setFocusedDay] = useState(() => new Date());
  const [visibleMonth, setVisibleMonth] = useState(() => monthStart(new Date()));
  const calendarRef = useRef<HTMLDivElement>(null);
  const moveFocus = useRef(false);
  const selected = parseLocal(value);
  const today = new Date();
  const todayKey = dateKey(today);
  const draftKey = draftDay ? dateKey(draftDay) : '';
  const focusKey = dateKey(focusedDay);
  const monthLength = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 0).getDate();
  const days = Array.from({ length: 42 }, (_, index) => {
    const day = index - visibleMonth.getDay() + 1;
    return day >= 1 && day <= monthLength ? new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), day) : null;
  });
  const draftValue = draftDay ? `${draftKey}T${draftTime}` : '';
  const draftDateTime = parseLocal(draftValue);
  // During a spring clock change some local times are skipped. Date silently normalizes those times.
  const validTime = draftDateTime && dateKey(draftDateTime) === draftKey
    && draftDateTime.getHours() === Number(draftTime.slice(0, 2))
    && draftDateTime.getMinutes() === Number(draftTime.slice(3));

  useEffect(() => {
    if (!anchor || !moveFocus.current) return;
    moveFocus.current = false;
    calendarRef.current?.querySelector<HTMLButtonElement>(`[data-day="${focusKey}"]`)?.focus();
  }, [anchor, focusKey]);

  /** Anchor the popup and initialize a fresh draft from the current field value. */
  function openPicker(target: HTMLElement) {
    if (disabled) return;
    const initial = selected ?? new Date();
    setDraftDay(selected);
    setDraftTime(/^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})/.exec(value)?.[1] ?? '12:00');
    setPanel('Date');
    setVisibleMonth(monthStart(initial));
    setFocusedDay(initial);
    setAnchor(target);
  }

  /** Browse a different month without changing the selected date. */
  function browseMonth(offset: number) {
    setVisibleMonth(monthStart(visibleMonth, offset));
    setFocusedDay(shiftMonth(focusedDay, offset));
  }

  /** Select a date for the draft and keep that day visible and keyboard reachable. */
  function chooseDay(day: Date) {
    setDraftDay(day);
    setFocusedDay(day);
    setVisibleMonth(monthStart(day));
  }

  /** Move calendar focus with date-grid keys, including across month boundaries. */
  function handleDayKey(event: KeyboardEvent<HTMLButtonElement>, day: Date) {
    let next = new Date(day);
    switch (event.key) {
      case 'ArrowLeft': next.setDate(day.getDate() - 1); break;
      case 'ArrowRight': next.setDate(day.getDate() + 1); break;
      case 'ArrowUp': next.setDate(day.getDate() - 7); break;
      case 'ArrowDown': next.setDate(day.getDate() + 7); break;
      case 'Home': next.setDate(day.getDate() - day.getDay()); break;
      case 'End': next.setDate(day.getDate() + 6 - day.getDay()); break;
      case 'PageUp': next = shiftMonth(day, event.shiftKey ? -12 : -1); break;
      case 'PageDown': next = shiftMonth(day, event.shiftKey ? 12 : 1); break;
      default: return;
    }
    event.preventDefault();
    if (dateKey(next) === dateKey(day)) return;
    moveFocus.current = true;
    setFocusedDay(next);
    setVisibleMonth(monthStart(next));
  }

  /** Open the date picker with Enter or Space without submitting the surrounding form. */
  function handleTriggerKey(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    openPicker(event.currentTarget);
  }

  /** Commit a valid local date and time, leaving the caller responsible for UTC conversion. */
  function apply() {
    if (!validTime || disabled) return;
    if (draftValue !== value) onChange(draftValue);
    setAnchor(null);
  }

  const open = Boolean(anchor) && !disabled;
  return <>
    <TextField label={label} value={selected ? displayFormat.format(selected) : ''} required={required} disabled={disabled}
      fullWidth size={size} onClick={(event) => openPicker(event.currentTarget)} onKeyDown={handleTriggerKey}
      sx={{ '& input': { cursor: disabled ? 'default' : 'pointer' } }}
      error={error} helperText={helperText} placeholder="Choose date and time"
      slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'aria-haspopup': 'dialog', 'aria-expanded': open, 'aria-controls': open ? dialogId : undefined },
        input: { readOnly: true, endAdornment: <InputAdornment position="end"><CalendarMonthRoundedIcon fontSize="small" color="primary" /></InputAdornment> } }} />
    <Popover open={open} anchorEl={anchor} onClose={() => setAnchor(null)}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      slotProps={{ paper: { id: dialogId, role: 'dialog', 'aria-label': `Choose ${label.toLowerCase()} date and time`,
        sx: { mt: 1, width: 560, maxWidth: 'calc(100vw - 32px)', border: '1px solid', borderColor: 'divider', borderRadius: 3, boxShadow: 12 } } }}>
      <Box sx={(theme) => ({ px: 2.5, py: 1.75, borderBottom: '1px solid', borderColor: 'divider',
        background: `linear-gradient(110deg, ${alpha(theme.palette.primary.main, 0.12)}, ${alpha(theme.palette.primary.main, 0.025)})` })}>
        <Stack direction="row" spacing={1.4} alignItems="center">
          <Box sx={(theme) => ({ width: 36, height: 36, flexShrink: 0, display: 'grid', placeItems: 'center', borderRadius: 2,
            color: 'primary.main', bgcolor: alpha(theme.palette.primary.main, 0.12) })}><CalendarMonthRoundedIcon fontSize="small" /></Box>
          <Box><Typography fontWeight={750}>{label}</Typography>
            <Typography variant="caption" color="text.secondary">{validTime ? displayFormat.format(draftDateTime) : 'Choose a date and time'} · Local time</Typography>
          </Box>
        </Stack>
      </Box>
      <Stack direction="row" spacing={0.5} sx={{ display: { xs: 'flex', sm: 'none' }, mx: 2, mt: 1.5,
        p: 0.5, bgcolor: 'action.hover', borderRadius: 2 }} role="group" aria-label="Picker view">
        {(['Date', 'Time'] as const).map(view => <Button key={view} type="button" fullWidth size="small"
          aria-pressed={panel === view} variant={panel === view ? 'contained' : 'text'} onClick={() => setPanel(view)}>{view}</Button>)}
      </Stack>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'minmax(0, 1fr) minmax(0, 224px)' } }}>
        <Box sx={{ display: { xs: panel === 'Date' ? 'block' : 'none', sm: 'block' }, p: { xs: 1.75, sm: 2.25 } }}>
          <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1.25 }}>
            <Typography fontWeight={750} aria-live="polite">{monthFormat.format(visibleMonth)}</Typography>
            <Stack direction="row" spacing={0.5}>
              <IconButton type="button" size="small" aria-label="Previous month" onClick={() => browseMonth(-1)}
                sx={{ bgcolor: 'action.hover', borderRadius: 1.5 }}><ChevronLeftRoundedIcon fontSize="small" /></IconButton>
              <IconButton type="button" size="small" aria-label="Next month" onClick={() => browseMonth(1)}
                sx={{ bgcolor: 'action.hover', borderRadius: 1.5 }}><ChevronRightRoundedIcon fontSize="small" /></IconButton>
            </Stack>
          </Stack>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', textAlign: 'center', mb: 0.5 }}>
            {weekdays.map(day => <Typography key={day} variant="caption" color="text.secondary" fontWeight={650}>{day}</Typography>)}
          </Box>
          <Box ref={calendarRef} role="group" aria-label="Calendar dates" sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 0.35 }}>
            {days.map((day, index) => {
              if (!day) return <Box key={index} aria-hidden sx={{ height: 36 }} />;
              const key = dateKey(day);
              const chosen = key === draftKey;
              const isToday = key === todayKey;
              return <Button key={key} data-day={key} type="button" aria-label={dayFormat.format(day)}
                aria-current={isToday ? 'date' : undefined} aria-pressed={chosen}
                tabIndex={key === focusKey ? 0 : -1} autoFocus={key === focusKey} onKeyDown={(event) => handleDayKey(event, day)}
                onClick={() => chooseDay(day)}
                sx={{ minWidth: 0, height: 36, p: 0, borderRadius: 1.5, fontVariantNumeric: 'tabular-nums',
                  color: chosen ? 'primary.contrastText' : isToday ? 'primary.main' : 'text.primary',
                  bgcolor: chosen ? 'primary.main' : 'transparent', fontWeight: chosen || isToday ? 750 : 500,
                  border: '1px solid', borderColor: isToday ? 'primary.main' : 'transparent',
                  '&:hover': { bgcolor: chosen ? 'primary.dark' : 'action.hover' },
                  '&.Mui-focusVisible': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 1 } }}>{day.getDate()}</Button>;
            })}
          </Box>
        </Box>
        <Box sx={{ display: { xs: panel === 'Time' ? 'block' : 'none', sm: 'block' }, p: { xs: 1.75, sm: 2.25 },
          borderLeftWidth: { xs: 0, sm: 1 }, borderLeftStyle: 'solid', borderColor: 'divider', bgcolor: 'action.hover' }}>
          <LocalTimePicker value={draftTime} onChange={setDraftTime} />
          {draftDay && !validTime && <Typography variant="caption" color="error">This local time is skipped by the clock change. Choose another time.</Typography>}
        </Box>
      </Box>
      <Stack direction="row" flexWrap="wrap" columnGap={0.75} rowGap={0.5} alignItems="center"
        sx={{ position: 'sticky', bottom: 0, px: 2, py: 1.5, borderTop: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
        {value && <Button type="button" size="small" color="inherit" onClick={() => { onChange(''); setAnchor(null); }}>Clear</Button>}
        <Button type="button" size="small" onClick={() => chooseDay(today)}>Today</Button>
        <Box sx={{ flex: 1 }} />
        <Button type="button" size="small" color="inherit" onClick={() => setAnchor(null)}>Cancel</Button>
        <Button type="button" size="small" variant="contained" onClick={apply} disabled={!validTime}>Apply</Button>
      </Stack>
    </Popover>
  </>;
}
