import { Box, Typography } from '@mui/material';

/** Keep related labels and values paired at narrow or wide dashboard widths. */
export default function CaseFields({ fields }: { fields: readonly (readonly [string, string])[] }) {
  return <Box component="dl" sx={{ m: 0, mt: 0.75, display: 'grid', gap: 0.75, gridTemplateColumns: { xs: 'minmax(0, 1fr)', sm: 'repeat(2, minmax(0, 1fr))' } }}>
    {fields.map(([label, value]) => <Box key={label} sx={{ minWidth: 0 }}>
      <Typography component="dt" variant="caption" color="text.secondary">{label}</Typography>
      <Typography component="dd" variant="body2" sx={{ m: 0, overflowWrap: 'anywhere' }}>{value}</Typography>
    </Box>)}
  </Box>;
}
