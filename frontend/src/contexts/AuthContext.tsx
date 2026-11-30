import { useEffect, useMemo, useState } from 'react';

import { ApiClient, apiBaseUrl } from '../services/apiClient';
import { AuthContext } from './auth-state';

import type { ReactNode } from 'react';
import type { PublicUser, RegistrationInput } from '../models/user';
import type { AuthContextValue } from './auth-state';

/**
 * Holds the signed-in user for the portal.
 * The session cookie is not readable here. The API is the source of the displayed account.
 *
 * @param props Provider children.
 * @returns Context provider.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const client = useMemo(() => new ApiClient(apiBaseUrl()), []);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    client
      .restoreSession()
      .then((restored) => {
        if (active) {
          setUser(restored);
        }
      })
      .catch(() => {
        if (active) {
          setUser(null);
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [client]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      client,
      login: async (username: string, password: string) => {
        const signedIn = await client.login(username, password);
        setUser(signedIn);
        return signedIn;
      },
      register: (input: RegistrationInput) => client.register(input),
      logout: async () => {
        try {
          await client.logout();
        } finally {
          setUser(null);
        }
      },
      refresh: async () => {
        setUser(await client.restoreSession());
      },
    }),
    [client, loading, user],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
