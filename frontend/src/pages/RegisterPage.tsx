import { Alert, Button, Link, Stack, TextField } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';

import { AuthFrame } from '../components/AuthFrame';
import { PasswordRequirements } from '../components/PasswordRequirements';
import { useAuth } from '../hooks/useAuth';
import { ApiError } from '../services/apiClient';

import type { FormEvent } from 'react';

/**
 * Browser registration form.
 * An administrator must approve the account after the email address is verified.
 *
 * @returns Registration page.
 */
export function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  /**
   * Submits the registration form.
   *
   * @param event Form submit event.
   */
  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setError('');

    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setPending(true);
    try {
      await register({ username, email, password, confirmPassword });
      navigate('/pending');
    } catch (caught) {
      setError(
        caught instanceof ApiError ? caught.message : 'Registration could not be completed.',
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthFrame title="Create an account">
      <Stack component="form" spacing={2} onSubmit={(event) => void handleSubmit(event)}>
        <Alert severity="info">
          An administrator must approve the account. Verify the email address before approval.
        </Alert>
        {error ? <Alert severity="error">{error}</Alert> : null}
        <TextField
          label="Username"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          autoComplete="username"
          required
        />
        <TextField
          label="Email"
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          autoComplete="email"
          required
        />
        <TextField
          label="Password"
          type="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="new-password"
          required
        />
        <TextField
          label="Confirm password"
          type="password"
          value={confirmPassword}
          onChange={(event) => setConfirmPassword(event.target.value)}
          autoComplete="new-password"
          required
        />
        <PasswordRequirements />
        <Button type="submit" variant="contained" size="large" disabled={pending}>
          {pending ? 'Creating account…' : 'Create account'}
        </Button>
        <Link component={RouterLink} to="/sign-in" underline="hover">
          Already have an account
        </Link>
      </Stack>
    </AuthFrame>
  );
}
