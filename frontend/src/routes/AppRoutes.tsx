import { Navigate, Route, Routes } from 'react-router-dom';

import { useAuth } from '../hooks/useAuth';
import { AdminUsersPage } from '../pages/AdminUsersPage';
import { ForgotPasswordPage } from '../pages/ForgotPasswordPage';
import { HomePage } from '../pages/HomePage';
import { PendingPage } from '../pages/PendingPage';
import { RegisterPage } from '../pages/RegisterPage';
import { SignInPage } from '../pages/SignInPage';
import { RequireAdmin, RequireAuth } from './guards';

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
