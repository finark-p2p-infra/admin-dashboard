import { CircularProgress, Stack, Typography } from '@mui/material';

/** A visible and announced status for an in-flight read. */
export default function LoadingStatus({ label }: { label: string }) {
  return <Stack direction="row" spacing={1} alignItems="center" role="status" aria-live="polite">
    <CircularProgress size={18} aria-hidden="true" />
    <Typography variant="body2">{label}</Typography>
  </Stack>;
}
