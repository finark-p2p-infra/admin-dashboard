import { useId, useState } from 'react';
import KeyboardArrowDownRoundedIcon from '@mui/icons-material/KeyboardArrowDownRounded';
import { Button, Menu, MenuItem } from '@mui/material';
import type { WalletSummary } from '../types';

interface WalletActionsProps {
  currency: WalletSummary['currency'];
}

/** Wallet operations are shown for navigation planning and are not active yet. */
export default function WalletActions({ currency }: WalletActionsProps) {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const buttonId = useId();
  const menuId = useId();
  const open = Boolean(anchor);

  return (
    <>
      <Button
        id={buttonId}
        size="small"
        variant="outlined"
        endIcon={<KeyboardArrowDownRoundedIcon />}
        aria-label={`${currency} wallet actions`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={(event) => setAnchor(event.currentTarget)}
      >
        Actions
      </Button>
      <Menu
        id={menuId}
        anchorEl={anchor}
        open={open}
        onClose={() => setAnchor(null)}
        slotProps={{ list: { 'aria-labelledby': buttonId } }}
      >
        <MenuItem disabled>Deposit</MenuItem>
        <MenuItem disabled>Transfer</MenuItem>
        <MenuItem disabled>Withdraw</MenuItem>
        <MenuItem disabled>View ledger</MenuItem>
      </Menu>
    </>
  );
}
