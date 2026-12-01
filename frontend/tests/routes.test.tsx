import { ThemeProvider } from '@mui/material';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useMemo, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { AuthContext } from '../src/contexts/auth-state';
import { AppRoutes } from '../src/routes/AppRoutes';
import { theme } from '../src/theme';
import { sampleUser } from './fixtures';
import { authValue, renderWithRoutes } from './render';

import type { PublicUser } from '../src/models/user';

describe('routes', () => {
  it('sends an anonymous visitor from a protected page to sign-in', async () => {
    renderWithRoutes('/', <AppRoutes />);

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('shows a progress indicator while the session is loading', () => {
    renderWithRoutes('/', <AppRoutes />, { loading: true });

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('sends a signed-in visitor away from the sign-in page', async () => {
    renderWithRoutes('/sign-in', <AppRoutes />, { user: sampleUser() });

    expect(await screen.findByText('Welcome, ada.lovelace')).toBeInTheDocument();
  });

  it('sends an unknown address to sign-in when nobody is signed in', async () => {
    renderWithRoutes('/missing', <AppRoutes />);

    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('sends a normal user away from user management', async () => {
    renderWithRoutes('/admin/users', <AppRoutes />, { user: sampleUser() });

    expect(await screen.findByText('Welcome, ada.lovelace')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
  });

  it('shows user management to an administrator', async () => {
    renderWithRoutes('/admin/users', <AppRoutes />, {
      user: sampleUser({ role: 'admin', username: 'root.admin' }),
    });

    expect(await screen.findByRole('heading', { name: 'Users' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Users' })).toBeInTheDocument();
  });

  it('signs out and returns to the sign-in page', async () => {
    const logout = vi.fn();

    function SignedInHome() {
      const [user, setUser] = useState<PublicUser | null>(sampleUser());
      const value = useMemo(
        () =>
          authValue({
            user,
            logout: logout.mockImplementation(async () => {
              setUser(null);
            }),
          }),
        [user],
      );

      return (
        <ThemeProvider theme={theme}>
          <MemoryRouter initialEntries={['/']}>
            <AuthContext.Provider value={value}>
              <AppRoutes />
            </AuthContext.Provider>
          </MemoryRouter>
        </ThemeProvider>
      );
    }

    render(<SignedInHome />);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(logout).toHaveBeenCalledOnce();
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });
});
