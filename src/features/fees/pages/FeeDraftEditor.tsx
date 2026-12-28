import { Alert, Button } from '@mui/material';
import type { MinorUnits } from '../../../shared/utils/matchAmount';
import { DraftForm, type EditorProps } from './CreateFeePage';

declare const __FEE_CURRENCIES__: { currencies: string[]; minorUnits: MinorUnits } | null;

/** The authenticated editor only consumes the catalogue compiled from Fee's pinned Commons build. */
export default function FeeDraftEditor(props: EditorProps) {
  const metadata = typeof __FEE_CURRENCIES__ === 'undefined' ? null : __FEE_CURRENCIES__;
  if (!metadata) return <Alert severity="error" action={<Button onClick={() => props.close()}>Back</Button>}>
    The fee currency catalogue is unavailable. Rebuild the dashboard before continuing.
  </Alert>;
  return <DraftForm {...props} metadata={metadata} />;
}
