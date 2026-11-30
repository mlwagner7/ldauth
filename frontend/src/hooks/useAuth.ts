import { useContext } from 'react';

import { AuthContext } from '../contexts/auth-state';

import type { AuthContextValue } from '../contexts/auth-state';

/**
 * Reads the authentication context.
 *
 * @returns Authentication state and actions.
 */
export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error('useAuth must be used inside AuthProvider.');
  }

  return value;
}
