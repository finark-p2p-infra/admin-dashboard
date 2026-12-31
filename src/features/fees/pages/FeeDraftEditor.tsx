import { Alert, Button } from '@mui/material';
import { feeCurrencies } from '../feeAmounts';
import { DraftForm, type EditorProps } from './CreateFeePage';

/** The authenticated editor only consumes the catalogue compiled from Fee's pinned Commons build. */
export default function FeeDraftEditor(props: EditorProps) {
  if (!feeCurrencies) return <Alert severity="error" action={<Button onClick={() => props.close()}>Back</Button>}>
    The fee currency catalogue is unavailable. Rebuild the dashboard before continuing.
  </Alert>;
  return <DraftForm {...props} metadata={feeCurrencies} />;
}
