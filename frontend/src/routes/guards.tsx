import { Box, CircularProgress } from '@mui/material';
import { Navigate } from 'react-router-dom';

import { useAuth } from '../hooks/useAuth';

import type { ReactNode } from 'react';

/**
 * Shows a loading indicator while the session check is in progress.
 *
 * @returns Loading state.
 */
function LoadingScreen() {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'center', pt: 8 }}>
      <CircularProgress />
    </Box>
  );
}

/**
 * Sends an anonymous visitor to sign-in.
 * This is a usability guard. The API rejects unauthenticated calls on its own.
 *
 * @param props Protected content.
 * @returns The content or a redirect.
 */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <LoadingScreen />;
  }

  if (!user) {
    return <Navigate to="/sign-in" replace />;
  }

  return children;
}

/**
 * Sends a non-administrator away from the user-management page.
 *
 * @param props Administrator content.
 * @returns The content or a redirect.
 */
export function RequireAdmin({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <LoadingScreen />;
  }

  if (!user) {
    return <Navigate to="/sign-in" replace />;
  }

  if (user.role !== 'admin') {
    return <Navigate to="/" replace />;
  }

  return children;
}
