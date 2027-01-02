import type { AdminSession } from '../../session/sessionApi';
import { useEffect, useState, useRef } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, TextField,
} from '@mui/material';
import type { UserRecord } from '../types';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError, apiMessage, updateProfile, uncertainUserOutcome } from '../api/usersApi';

interface UpdateProfileDialogProps {
  session?: AdminSession;
  recheck?: () => void;
  open: boolean;
  onClose: () => void;
  user: UserRecord;
}

/** Populate editable fields from the selected user. */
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

/** Edit a selected profile and refresh cached user records on success. */
export default function UpdateProfileDialog({ open, onClose, user, session, recheck }: UpdateProfileDialogProps) {
  const live = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const [uncertain, setUncertain] = useState(false);
  const [fields, setFields] = useState(() => profileFields(user));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const queryClient = useQueryClient();

  useEffect(() => {
    if (open) {
      setFields(profileFields(user));
      setError('');
      setUncertain(false);
    }
  }, [open, user.id]);

  /** Update the corresponding form field. */
  function setField(field: keyof typeof fields, value: string) {
    setFields((current) => ({ ...current, [field]: value }));
  }

  /** Save editable fields and retain the form with safe guidance if the update fails. */
  async function save() {
    if (!fields.firstName.trim() || !fields.lastName.trim() || (fields.phoneNumber && !/^\+[1-9]\d{7,14}$/.test(fields.phoneNumber))) {
      setError('Enter a first and last name and a valid international phone number.'); return;
    }
    setBusy(true); setError('');
    try {
      await updateProfile(user.id, fields, session);
      if (!live.current) return;
      await queryClient.invalidateQueries({ queryKey: ['user', user.id] });
      await queryClient.invalidateQueries({ queryKey: ['users'] });
      if (live.current) onClose();
    } catch (err) {
      if (!live.current) return;
      if (err instanceof ApiError && (err.status === 401 || err.status === 403)) recheck?.();
      if (uncertainUserOutcome(err) || (err instanceof ApiError && err.status === 409)) {
        // Reconcile the selected record before allowing another edit. Never replay a PATCH automatically.
        setUncertain(true);
        setError('The update could not be confirmed. Close this window and check the refreshed profile before editing again.');
        await queryClient.invalidateQueries({ queryKey: ['user', user.id] });
      } else setError(apiMessage(err, 'Unable to update profile.'));
    } finally {
      if (live.current) setBusy(false);
    }
  }

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="update-profile-title">
      <DialogTitle id="update-profile-title">Update profile</DialogTitle>
      <DialogContent>
        {error && <Alert severity="error" sx={{ mb: 2.5 }}>{error}</Alert>}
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
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="contained" disabled={busy || uncertain} onClick={() => void save()}>{busy ? 'Saving…' : 'Save changes'}</Button>
      </DialogActions>
    </Dialog>
  );
}
