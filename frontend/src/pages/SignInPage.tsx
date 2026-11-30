import { Alert, Box, Button, Link, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';

import { AppLayout } from '../components/AppLayout';
import { useAuth } from '../hooks/useAuth';
import { ApiError } from '../services/apiClient';

import type { FormEvent } from 'react';

/**
 * Username and password sign-in form.
 *
 * @returns Sign-in page.
 */
export function SignInPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  /**
   * Submits credentials and routes the user based on the API result.
   *
   * @param event Form submit event.
   */
  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setError('');
    setPending(true);

    try {
      await login(username, password);
      navigate('/');
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'account_pending') {
        navigate('/pending');
        return;
      }

      setError(caught instanceof ApiError ? caught.message : 'Sign-in could not be completed.');
    } finally {
      setPending(false);
    }
  }

  return (
    <AppLayout>
      <Box component="form" sx={{ maxWidth: 420 }} onSubmit={(event) => void handleSubmit(event)}>
        <Stack spacing={2}>
          <Typography variant="h4">Sign in</Typography>
          {error ? <Alert severity="error">{error}</Alert> : null}
          <TextField
            label="Username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoComplete="username"
            required
          />
          <TextField
            label="Password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="current-password"
            required
          />
          <Button type="submit" variant="contained" disabled={pending}>
            {pending ? 'Signing in…' : 'Sign in'}
          </Button>
          <Link component={RouterLink} to="/forgot-password">
            Forgot password
          </Link>
          <Link component={RouterLink} to="/register">
            Create an account
          </Link>
        </Stack>
      </Box>
    </AppLayout>
  );
}
