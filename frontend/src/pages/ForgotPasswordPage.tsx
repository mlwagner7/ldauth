import { Alert, Box, Button, Link, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { AppLayout } from '../components/AppLayout';
import { useAuth } from '../hooks/useAuth';
import { ApiError } from '../services/apiClient';

import type { FormEvent } from 'react';

/**
 * Starts Firebase password recovery.
 * The completion message is generic for every accepted request.
 *
 * @returns Forgot-password page.
 */
export function ForgotPasswordPage() {
  const { client } = useAuth();
  const [identifier, setIdentifier] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  /**
   * Submits the username or email address.
   *
   * @param event Form submit event.
   */
  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setError('');
    setMessage('');
    setPending(true);

    try {
      setMessage(await client.forgotPassword(identifier));
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : 'Password recovery could not be started.',
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <AppLayout>
      <Box component="form" sx={{ maxWidth: 480 }} onSubmit={(event) => void handleSubmit(event)}>
        <Stack spacing={2}>
          <Typography variant="h4">Forgot password</Typography>
          <Typography color="text.secondary">
            Enter a username or email address. Accounts created without a recovery email cannot
            reset a password here.
          </Typography>
          {message ? <Alert severity="success">{message}</Alert> : null}
          {error ? <Alert severity="error">{error}</Alert> : null}
          <TextField
            label="Username or email"
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
            required
          />
          <Button type="submit" variant="contained" disabled={pending}>
            {pending ? 'Sending…' : 'Send recovery email'}
          </Button>
          <Link component={RouterLink} to="/sign-in">
            Return to sign in
          </Link>
        </Stack>
      </Box>
    </AppLayout>
  );
}
