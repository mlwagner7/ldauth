import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { SignInPage } from '../../src/pages/SignInPage';
import { ApiError } from '../../src/services/apiClient';
import { sampleUser } from '../fixtures';
import { renderWithRoutes } from '../render';

describe('SignInPage', () => {
  it('opens the home page after a successful sign-in', async () => {
    const user = userEvent.setup();
    const login = vi.fn().mockResolvedValue(sampleUser());
    renderWithRoutes(
      '/sign-in',
      <Routes>
        <Route path="/sign-in" element={<SignInPage />} />
        <Route path="/" element={<div>home</div>} />
      </Routes>,
      { login },
    );

    await user.type(screen.getByRole('textbox', { name: /^Username/ }), 'ada.lovelace');
    await user.type(screen.getByLabelText(/^Password/), 'secret');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(login).toHaveBeenCalledWith('ada.lovelace', 'secret');
    expect(await screen.findByText('home')).toBeInTheDocument();
  });

  it('opens the approval page when the account is pending', async () => {
    const user = userEvent.setup();
    const login = vi
      .fn()
      .mockRejectedValue(
        new ApiError(403, 'account_pending', 'The account is waiting for an administrator.'),
      );
    renderWithRoutes(
      '/sign-in',
      <Routes>
        <Route path="/sign-in" element={<SignInPage />} />
        <Route path="/pending" element={<div>pending approval</div>} />
      </Routes>,
      { login },
    );

    await user.type(screen.getByRole('textbox', { name: /^Username/ }), 'ada.lovelace');
    await user.type(screen.getByLabelText(/^Password/), 'secret');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('pending approval')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows the API message when sign-in fails', async () => {
    const user = userEvent.setup();
    const login = vi
      .fn()
      .mockRejectedValue(
        new ApiError(401, 'invalid_credentials', 'The username or password is wrong.'),
      );
    renderWithRoutes('/sign-in', <SignInPage />, { login });

    await user.type(screen.getByRole('textbox', { name: /^Username/ }), 'ada.lovelace');
    await user.type(screen.getByLabelText(/^Password/), 'wrong');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The username or password is wrong.',
    );
  });
});
