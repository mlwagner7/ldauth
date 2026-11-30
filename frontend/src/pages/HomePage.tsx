import { Paper, Stack, Typography } from '@mui/material';

import { AppLayout } from '../components/AppLayout';
import { useAuth } from '../hooks/useAuth';

/**
 * Authenticated landing page.
 * The account fields come from the API, not from values typed into the sign-in form.
 *
 * @returns Home page.
 */
export function HomePage() {
  const { user } = useAuth();

  return (
    <AppLayout centered>
      <Paper
        elevation={0}
        sx={{
          p: { xs: 3, sm: 4 },
          border: '1px solid',
          borderColor: 'divider',
          boxShadow: '0 16px 40px rgba(31, 75, 110, 0.08)',
        }}
      >
        <Stack spacing={1}>
          <Typography variant="h4">Welcome, {user?.username}</Typography>
          <Typography>Role: {user?.role}</Typography>
          <Typography>Status: {user?.status}</Typography>
          <Typography>Email: {user?.email ?? 'No recovery email'}</Typography>
          <Typography>Email verified: {user?.emailVerified ? 'Yes' : 'No'}</Typography>
          <Typography color="text.secondary" sx={{ pt: 2 }}>
            Firebase Authentication verified the password. Redis is the authorization store for the
            role and account status shown here.
          </Typography>
        </Stack>
      </Paper>
    </AppLayout>
  );
}
