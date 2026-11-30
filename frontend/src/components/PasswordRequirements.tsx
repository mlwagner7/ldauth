import { Typography } from '@mui/material';

/**
 * Explains the password rule shown on the registration form.
 * The API enforces the same minimum length and does not require character classes.
 *
 * @returns Requirement text.
 */
export function PasswordRequirements() {
  return (
    <Typography variant="body2" color="text.secondary">
      Use at least 15 characters. Spaces are allowed, so a passphrase is a good choice. The maximum
      length is 128 characters.
    </Typography>
  );
}
