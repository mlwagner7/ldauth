import { Box, CircularProgress } from '@mui/material';
import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';

import { useAuth } from '../hooks/useAuth';
import { AdminUsersPage } from '../pages/AdminUsersPage';
import { ForgotPasswordPage } from '../pages/ForgotPasswordPage';
import { HomePage } from '../pages/HomePage';
import { PendingPage } from '../pages/PendingPage';
import { RegisterPage } from '../pages/RegisterPage';
import { SignInPage } from '../pages/SignInPage';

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
function RequireAuth({ children }: { children: ReactNode }) {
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
function RequireAdmin({ children }: { children: ReactNode }) {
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

/**
 * Application routes.
 *
 * @returns Route table.
 */
export function AppRoutes() {
  const { user, loading } = useAuth();

  return (
    <Routes>
      <Route
        path="/sign-in"
        element={user && !loading ? <Navigate to="/" replace /> : <SignInPage />}
      />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/pending" element={<PendingPage />} />
      <Route
        path="/"
        element={
          <RequireAuth>
            <HomePage />
          </RequireAuth>
        }
      />
      <Route
        path="/admin/users"
        element={
          <RequireAdmin>
            <AdminUsersPage />
          </RequireAdmin>
        }
      />
      <Route path="*" element={<Navigate to={user ? '/' : '/sign-in'} replace />} />
    </Routes>
  );
}
