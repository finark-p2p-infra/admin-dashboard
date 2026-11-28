import { useState, type ChangeEvent, type KeyboardEvent } from 'react';
import AccessTimeRoundedIcon from '@mui/icons-material/AccessTimeRounded';
import { Box, Button, InputBase, Stack, Typography } from '@mui/material';
import { alpha, type SxProps, type Theme } from '@mui/material/styles';

interface LocalTimePickerProps {
  value: string;
  onChange: (value: string) => void;
}

const hours = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const minuteShortcuts = ['00', '15', '30', '45'];
const periods = ['AM', 'PM'] as const;

const optionStyle: SxProps<Theme> = (theme) => ({
  minWidth: 0,
  minHeight: 32,
  p: 0.25,
  borderRadius: 1.5,
  color: 'text.secondary',
  fontVariantNumeric: 'tabular-nums',
  '&[aria-pressed="true"]': {
    bgcolor: alpha(theme.palette.primary.main, 0.15),
    color: 'primary.main',
    fontWeight: 750,
  },
  '&.Mui-focusVisible': { outline: `2px solid ${theme.palette.primary.main}`, outlineOffset: 1 },
});

/** Display a local 24-hour value as a 12-hour picker with precise minute entry. */
export default function LocalTimePicker({ value, onChange }: LocalTimePickerProps) {
  const [minuteDraft, setMinuteDraft] = useState<string | null>(null);
  const [hourText, minute] = value.split(':');
  const hour = Number(hourText);
  const hourOfDay = hour % 12 || 12;
  const period = hour >= 12 ? 'PM' : 'AM';

  /** Convert a 12-hour selection to the same local time format used by the form. */
  function selectHour(nextHour: number, nextPeriod: typeof period) {
    const fullHour = nextHour % 12 + (nextPeriod === 'PM' ? 12 : 0);
    onChange(`${String(fullHour).padStart(2, '0')}:${minute}`);
  }

  /** Apply any minute from 0 through 59 while allowing the input to be briefly empty. */
  function editMinute(event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) {
    const next = event.target.value;
    if (!/^\d{0,2}$/.test(next) || Number(next) > 59) return;
    setMinuteDraft(next);
    if (next) onChange(`${hourText}:${next.padStart(2, '0')}`);
  }

  /** Finish minute editing without submitting the form behind the picker. */
  function finishMinute(event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    event.currentTarget.blur();
  }

  return (
    <Stack spacing={1.25}>
      <Stack direction="row" spacing={0.75} alignItems="center">
        <AccessTimeRoundedIcon sx={{ color: 'primary.main', fontSize: 19 }} aria-hidden="true" />
        <Typography variant="subtitle2" fontWeight={700}>Time</Typography>
      </Stack>
      <Stack direction="row" spacing={1} alignItems="center" justifyContent="space-between" sx={(theme) => ({
        px: 1, py: 0.75, borderRadius: 2, bgcolor: alpha(theme.palette.primary.main, 0.07),
        border: '1px solid', borderColor: 'divider',
      })}>
        <Stack direction="row" spacing={0.25} alignItems="baseline" sx={{ fontVariantNumeric: 'tabular-nums' }}>
          <Typography component="span" sx={{ fontSize: '1.65rem', fontWeight: 750 }}>
            <Box component="span" sx={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clipPath: 'inset(50%)' }}>Hour </Box>
            {String(hourOfDay).padStart(2, '0')}
          </Typography>
          <Typography component="span" aria-hidden="true" sx={{ fontSize: '1.5rem', color: 'text.secondary' }}>:</Typography>
          <InputBase value={minuteDraft ?? minute} onChange={editMinute} onKeyDown={finishMinute}
            onFocus={(event) => event.target.select()} onBlur={() => setMinuteDraft(null)}
            inputProps={{ 'aria-label': 'Minutes (00 to 59)', inputMode: 'numeric', maxLength: 2 }}
            sx={{ width: '2ch', fontSize: '1.65rem', fontWeight: 750, lineHeight: 1.35, borderRadius: 0.5,
              '& input': { p: 0, fontVariantNumeric: 'tabular-nums', borderBottom: '1px dashed', borderColor: 'text.secondary' },
              '&.Mui-focused': { outline: '2px solid', outlineColor: 'primary.main', outlineOffset: 2 },
            }} />
        </Stack>
        <Stack direction="row" spacing={0.25} role="group" aria-label="Time of day">
          {periods.map((nextPeriod) => <Button key={nextPeriod} type="button" size="small" aria-pressed={period === nextPeriod}
            onClick={() => selectHour(hourOfDay, nextPeriod)} sx={optionStyle}>{nextPeriod}</Button>)}
        </Stack>
      </Stack>
      <Box>
        <Typography variant="caption" fontWeight={700} color="text.secondary">Hour</Typography>
        <Box role="group" aria-label="Select hour" sx={{ mt: 0.25, display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 0.25 }}>
          {hours.map((nextHour) => <Button key={nextHour} type="button" aria-label={`${nextHour} ${period}`}
            aria-pressed={hourOfDay === nextHour} onClick={() => selectHour(nextHour, period)} sx={optionStyle}>{nextHour}</Button>)}
        </Box>
      </Box>
      <Box>
        <Typography variant="caption" fontWeight={700} color="text.secondary">Minute shortcuts</Typography>
        <Box role="group" aria-label="Minute shortcuts" sx={{ mt: 0.25, display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 0.5 }}>
          {minuteShortcuts.map((nextMinute) => <Button key={nextMinute} type="button" variant="outlined" size="small"
            aria-label={`${nextMinute} minutes`} aria-pressed={minute === nextMinute}
            onClick={() => onChange(`${hourText}:${nextMinute}`)} sx={optionStyle}>:{nextMinute}</Button>)}
        </Box>
      </Box>
    </Stack>
  );
}
