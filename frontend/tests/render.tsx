import { ThemeProvider } from '@mui/material';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';

import { AuthContext } from '../src/contexts/auth-state';
import { theme } from '../src/theme';

import type { ReactElement } from 'react';
import type { AuthContextValue } from '../src/contexts/auth-state';
import type { ApiClient } from '../src/services/apiClient';

/**
 * Builds the API client methods a page can call.
 * Unspecified methods are unused stand-ins.
 *
 * @param overrides Methods the test wants to observe.
 * @returns Client double.
 */
export function fakeClient(overrides: Partial<ApiClient> = {}): ApiClient {
  return {
    forgotPassword: vi.fn(),
    resendVerification: vi.fn(),
    listUsers: vi.fn().mockResolvedValue([]),
    changeStatus: vi.fn(),
    changeRole: vi.fn(),
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn(),
    restoreSession: vi.fn(),
    ...overrides,
  } as unknown as ApiClient;
}

/**
 * Builds authentication state for a page rendered outside the real provider.
 *
 * @param overrides User, loading flag, or action doubles.
 * @returns Context value.
 */
export function authValue(overrides: Partial<AuthContextValue> = {}): AuthContextValue {
  const client = fakeClient();
  return {
    user: null,
    loading: false,
    login: vi.fn(),
    register: vi.fn(),
    logout: vi.fn().mockResolvedValue(undefined),
    refresh: vi.fn().mockResolvedValue(undefined),
    ...overrides,
    client: overrides.client ?? client,
  };
}

/**
 * Renders routes with the portal theme, router, and authentication context.
 *
 * @param path Initial address.
 * @param routes Route table.
 * @param auth Authentication overrides.
 * @returns Render result and the context value the page received.
 */
export function renderWithRoutes(
  path: string,
  routes: ReactElement,
  auth: Partial<AuthContextValue> = {},
) {
  const value = authValue(auth);
  const view = render(
    <ThemeProvider theme={theme}>
      <MemoryRouter initialEntries={[path]}>
        <AuthContext.Provider value={value}>{routes}</AuthContext.Provider>
      </MemoryRouter>
    </ThemeProvider>,
  );

  return { ...view, auth: value };
}
