import { Typography } from '@mui/material';

/**
 * Explains that Firebase checks the password.
 *
 * @returns Requirement text.
 */
export function PasswordRequirements() {
  return (
    <Typography variant="body2" color="text.secondary">
      Use at least 12 characters, with an uppercase letter, a lowercase letter, a number, and a
      special character. Spaces are allowed. If the password is rejected, the reason is shown here.
    </Typography>
  );
}
