import { useEffect, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField,
} from '@mui/material';
import type { UserRecord } from '../types';

interface UpdateProfileDialogProps {
  open: boolean;
  onClose: () => void;
  user: UserRecord;
}

function profileFields(user: UserRecord) {
  // The original example records only store a display name; newer samples have
  // separate names. This fallback is only for prefilling the prototype form.
  const [firstName = '', ...lastName] = user.name.trim().split(/\s+/);
  return {
    firstName: user.firstName ?? firstName,
    lastName: user.lastName ?? lastName.join(' '),
    phoneNumber: user.phoneNumber ?? '',
    countryOfResidence: user.countryOfResidence ?? '',
    nationality: user.nationality ?? '',
  };
}

export default function UpdateProfileDialog({ open, onClose, user }: UpdateProfileDialogProps) {
  const [fields, setFields] = useState(() => profileFields(user));

  useEffect(() => {
    if (open) setFields(profileFields(user));
  }, [open, user]);

  function setField(field: keyof typeof fields, value: string) {
    setFields((current) => ({ ...current, [field]: value }));
  }

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" aria-labelledby="update-profile-title">
      <DialogTitle id="update-profile-title">Update profile</DialogTitle>
      <DialogContent>
        <Alert severity="info" sx={{ mb: 2.5 }}>
          This form is a preview. Saving profile changes will be available after API integration.
        </Alert>
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' }, gap: 2, pt: 0.5 }}>
          <TextField label="First name" value={fields.firstName} required fullWidth autoFocus
            onChange={(event) => setField('firstName', event.target.value)}
            slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField label="Last name" value={fields.lastName} required fullWidth
            onChange={(event) => setField('lastName', event.target.value)}
            slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField label="Email address" value={user.email} disabled fullWidth
            helperText="Email changes require verification." />
          <TextField label="Phone number" value={fields.phoneNumber} fullWidth
            onChange={(event) => setField('phoneNumber', event.target.value)}
            helperText="Optional. Use international format." slotProps={{ htmlInput: { maxLength: 20 } }} />
          <TextField label="Country of residence" value={fields.countryOfResidence} fullWidth
            onChange={(event) => setField('countryOfResidence', event.target.value)}
            slotProps={{ htmlInput: { maxLength: 80 } }} />
          <TextField label="Nationality" value={fields.nationality} fullWidth
            onChange={(event) => setField('nationality', event.target.value)}
            slotProps={{ htmlInput: { maxLength: 80 } }} />
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="contained" disabled>Save changes</Button>
      </DialogActions>
    </Dialog>
  );
}
