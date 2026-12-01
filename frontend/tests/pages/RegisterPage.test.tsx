import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { RegisterPage } from '../../src/pages/RegisterPage';
import { sampleUser } from '../fixtures';
import { renderWithRoutes } from '../render';

describe('RegisterPage', () => {
  it('stops when the two passwords differ', async () => {
    const user = userEvent.setup();
    const register = vi.fn();
    renderWithRoutes('/register', <RegisterPage />, { register });

    await user.type(screen.getByRole('textbox', { name: /^Username/ }), 'ada.lovelace');
    await user.type(screen.getByRole('textbox', { name: /^Email/ }), 'ada@example.com');
    await user.type(screen.getByLabelText(/^Password/), 'Correct horse battery 1!');
    await user.type(screen.getByLabelText(/^Confirm password/), 'Correct horse battery 2!');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(register).not.toHaveBeenCalled();
    expect(screen.getByText('Passwords do not match.')).toBeInTheDocument();
  });

  it('registers the account and opens the approval page', async () => {
    const user = userEvent.setup();
    const register = vi.fn().mockResolvedValue(sampleUser({ status: 'pending' }));
    renderWithRoutes(
      '/register',
      <Routes>
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/pending" element={<div>pending approval</div>} />
      </Routes>,
      { register },
    );

    await user.type(screen.getByRole('textbox', { name: /^Username/ }), 'ada.lovelace');
    await user.type(screen.getByRole('textbox', { name: /^Email/ }), 'ada@example.com');
    await user.type(screen.getByLabelText(/^Password/), 'Correct horse battery 1!');
    await user.type(screen.getByLabelText(/^Confirm password/), 'Correct horse battery 1!');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(register).toHaveBeenCalledWith({
      username: 'ada.lovelace',
      email: 'ada@example.com',
      password: 'Correct horse battery 1!',
      confirmPassword: 'Correct horse battery 1!',
    });
    expect(await screen.findByText('pending approval')).toBeInTheDocument();
  });
});
