import { useId, useState } from 'react';
import CalendarMonthRoundedIcon from '@mui/icons-material/CalendarMonthRounded';
import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { Box, Button, IconButton, InputAdornment, Popover, Stack, TextField, Typography } from '@mui/material';

interface DateTimeFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  helperText?: string;
  error?: boolean;
  required?: boolean;
  disabled?: boolean;
}

const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Represent a local calendar date without converting through UTC. */
function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** Parse the form's local datetime value without changing its timezone. */
function parseLocal(value: string): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Show a local date and time in a compact, readable field. */
function displayDateTime(value: string): string {
  const date = parseLocal(value);
  return date ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date) : '';
}

/** Select a local date and time through a theme-aware calendar popover. */
export default function DateTimeField({ label, value, onChange, helperText, error, required, disabled }: DateTimeFieldProps) {
  const dialogId = useId();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [visibleMonth, setVisibleMonth] = useState(() => new Date());
  const [timeDraft, setTimeDraft] = useState('');
  const selected = parseLocal(value);
  const today = new Date();
  const firstDay = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth(), 1);
  const monthLength = new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + 1, 0).getDate();
  const monthTitle = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(firstDay);
  const cells = Array.from({ length: Math.ceil((firstDay.getDay() + monthLength) / 7) * 7 }, (_, index) => {
    const day = index - firstDay.getDay() + 1;
    return day > 0 && day <= monthLength ? new Date(firstDay.getFullYear(), firstDay.getMonth(), day) : null;
  });

  /** Open on the current selection (or this month) and anchor the popup to its field. */
  function openCalendar(target: HTMLElement) {
    if (disabled) return;
    const initial = selected ?? new Date();
    setVisibleMonth(new Date(initial.getFullYear(), initial.getMonth(), 1));
    setTimeDraft(value.slice(11, 16));
    setAnchor(target);
  }

  /** Write the chosen local day and retain the selected time, defaulting to noon. */
  function chooseDate(day: Date) {
    const time = /^\d{4}-\d{2}-\d{2}T(\d{2}:\d{2})/.exec(value)?.[1] ?? '12:00';
    setTimeDraft(time);
    onChange(`${dateKey(day)}T${time}`);
  }

  /** Change only the month displayed in the calendar, keeping the selected value intact. */
  function moveMonth(amount: number) {
    setVisibleMonth((month) => new Date(month.getFullYear(), month.getMonth() + amount, 1));
  }

  return <>
    <TextField label={label} value={displayDateTime(value)} required={required} disabled={disabled} fullWidth
      onClick={(event) => openCalendar(event.currentTarget)}
      onKeyDown={(event) => { if (event.target instanceof HTMLInputElement && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); openCalendar(event.currentTarget); } }}
      sx={{ '& input': { cursor: disabled ? 'default' : 'pointer' } }}
      error={error} helperText={helperText} placeholder="Choose date and time"
      slotProps={{ inputLabel: { shrink: true }, htmlInput: { 'aria-haspopup': 'dialog', 'aria-expanded': Boolean(anchor), 'aria-controls': anchor ? dialogId : undefined }, input: { readOnly: true, endAdornment: <InputAdornment position="end">
        <IconButton aria-label={`Choose ${label.toLowerCase()} date and time`} aria-haspopup="dialog" aria-expanded={Boolean(anchor)}
          aria-controls={anchor ? dialogId : undefined} disabled={disabled} edge="end">
          <CalendarMonthRoundedIcon />
        </IconButton>
      </InputAdornment> } }} />
    <Popover open={Boolean(anchor)} anchorEl={anchor} onClose={() => setAnchor(null)}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }} transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      slotProps={{ paper: { id: dialogId, role: 'dialog', 'aria-label': `Choose ${label.toLowerCase()} date and time`, sx: { mt: 1, width: 320, maxWidth: 'calc(100vw - 32px)', border: '1px solid', borderColor: 'divider', borderRadius: 3, p: 2, boxShadow: 8 } } }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
        <Box><Typography fontWeight={700}>Select date &amp; time</Typography><Typography variant="caption" color="text.secondary">Your local time</Typography></Box>
        <Stack direction="row"><IconButton size="small" aria-label="Previous month" onClick={() => moveMonth(-1)}><ChevronLeftRoundedIcon /></IconButton>
          <IconButton size="small" aria-label="Next month" onClick={() => moveMonth(1)}><ChevronRightRoundedIcon /></IconButton></Stack>
      </Stack>
      <Typography fontWeight={700} sx={{ mb: 1 }} aria-live="polite">{monthTitle}</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', textAlign: 'center', mb: 0.5 }}>
        {weekdays.map((day) => <Typography key={day} variant="caption" color="text.secondary" aria-label={day} fontWeight={700}>{day[0]}</Typography>)}
      </Box>
      <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 0.25 }}>
        {cells.map((day, index) => day ? <Button key={dateKey(day)} type="button" aria-label={new Intl.DateTimeFormat(undefined, { dateStyle: 'full' }).format(day)}
          aria-pressed={selected ? dateKey(day) === dateKey(selected) : false}
          autoFocus={dateKey(day) === dateKey(selected ?? today)} onClick={() => chooseDate(day)}
          sx={{ minWidth: 0, width: 36, height: 36, p: 0, borderRadius: 2, mx: 'auto',
            color: selected && dateKey(day) === dateKey(selected) ? 'primary.contrastText' : 'text.primary',
            bgcolor: selected && dateKey(day) === dateKey(selected) ? 'primary.main' : 'transparent',
            border: dateKey(day) === dateKey(today) ? '1px solid' : '1px solid transparent', borderColor: dateKey(day) === dateKey(today) ? 'primary.main' : 'transparent',
            '&:hover': { bgcolor: selected && dateKey(day) === dateKey(selected) ? 'primary.dark' : 'action.hover' } }}>{day.getDate()}</Button>
          : <Box key={`empty-${index}`} />)}
      </Box>
      <TextField type="time" label="Time" value={selected ? timeDraft : ''} disabled={!selected}
        onChange={(event) => { setTimeDraft(event.target.value); if (selected && event.target.value) onChange(`${dateKey(selected)}T${event.target.value}`); }}
        onBlur={() => { if (!timeDraft) setTimeDraft(value.slice(11, 16)); }}
        fullWidth size="small" sx={{ mt: 2 }} slotProps={{ inputLabel: { shrink: true } }} />
      <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 1.5 }}>
        <Button size="small" onClick={() => { onChange(''); setAnchor(null); }} disabled={!value}>Clear</Button>
        <Stack direction="row" spacing={0.5}><Button size="small" onClick={() => { setVisibleMonth(new Date(today.getFullYear(), today.getMonth(), 1)); chooseDate(today); }}>Today</Button>
          <Button size="small" variant="contained" onClick={() => setAnchor(null)}>Done</Button></Stack>
      </Stack>
    </Popover>
  </>;
}
