import { Alert, Button, Link, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink } from 'react-router-dom';

import { AppLayout } from '../components/AppLayout';
import { useAuth } from '../hooks/useAuth';
import { ApiError } from '../services/apiClient';

import type { FormEvent } from 'react';

/**
 * Explains that a new account cannot sign in until an administrator approves it.
 * The same page can request another verification email.
 *
 * @returns Pending-approval page.
 */
export function PendingPage() {
  const { client } = useAuth();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  /**
   * Requests another verification message.
   *
   * @param event Form submit event.
   */
  async function handleResend(event: FormEvent): Promise<void> {
    event.preventDefault();
    setError('');
    setMessage('');
    setPending(true);

    try {
      setMessage(await client.resendVerification(username, password));
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : 'The verification message could not be sent.',
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <AppLayout>
      <Stack spacing={3} sx={{ maxWidth: 560 }}>
        <Typography variant="h4">Approval required</Typography>
        <Alert severity="info">
          The account is waiting for an administrator. If you registered with an email address,
          verify it before the account can be approved.
        </Alert>
        <Stack component="form" spacing={2} onSubmit={(event) => void handleResend(event)}>
          <Typography variant="h6">Resend verification email</Typography>
          {message ? <Alert severity="success">{message}</Alert> : null}
          {error ? <Alert severity="error">{error}</Alert> : null}
          <TextField
            label="Username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            required
          />
          <TextField
            label="Password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
          <Button type="submit" variant="outlined" disabled={pending}>
            {pending ? 'Sending…' : 'Resend verification email'}
          </Button>
        </Stack>
        <Link component={RouterLink} to="/sign-in">
          Return to sign in
        </Link>
      </Stack>
    </AppLayout>
  );
}
