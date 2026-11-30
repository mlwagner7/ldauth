import { createContext } from 'react';

import type { PublicUser, RegistrationInput } from '../models/user';
import type { ApiClient } from '../services/apiClient';

/** Values shared by the authentication provider and the pages that use it. */
export type AuthContextValue = {
  user: PublicUser | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<PublicUser>;
  register: (input: RegistrationInput) => Promise<PublicUser>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  client: ApiClient;
};

/** React context for the signed-in user. The provider lives in a separate component file. */
export const AuthContext = createContext<AuthContextValue | undefined>(undefined);
