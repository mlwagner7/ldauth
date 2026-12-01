import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { AdminUsersPage } from '../src/pages/AdminUsersPage';
import { ForgotPasswordPage } from '../src/pages/ForgotPasswordPage';
import { PendingPage } from '../src/pages/PendingPage';
import { RegisterPage } from '../src/pages/RegisterPage';
import { SignInPage } from '../src/pages/SignInPage';
import { ApiError } from '../src/services/apiClient';
import { sampleUser } from './fixtures';
import { fakeClient, renderWithRoutes } from './render';

describe('sign-in page', () => {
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

describe('registration page', () => {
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

describe('recovery pages', () => {
  it('shows the generic recovery message', async () => {
    const user = userEvent.setup();
    const client = fakeClient({
      forgotPassword: vi.fn().mockResolvedValue('If the account can recover, a message was sent.'),
    });
    renderWithRoutes('/forgot-password', <ForgotPasswordPage />, { client });

    await user.type(screen.getByRole('textbox', { name: /^Username or email/ }), 'ada.lovelace');
    await user.click(screen.getByRole('button', { name: 'Send recovery email' }));

    expect(client.forgotPassword).toHaveBeenCalledWith('ada.lovelace');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'If the account can recover, a message was sent.',
    );
  });

  it('shows an error when another verification email cannot be sent', async () => {
    const user = userEvent.setup();
    const client = fakeClient({
      resendVerification: vi
        .fn()
        .mockRejectedValue(
          new ApiError(429, 'rate_limited', 'Too many requests. Try again later.'),
        ),
    });
    renderWithRoutes('/pending', <PendingPage />, { client });

    await user.type(screen.getByRole('textbox', { name: /^Username/ }), 'ada.lovelace');
    await user.type(screen.getByLabelText(/^Password/), 'secret');
    await user.click(screen.getByRole('button', { name: 'Resend verification email' }));

    expect(await screen.findByText('Too many requests. Try again later.')).toBeInTheDocument();
  });
});

describe('administrator page', () => {
  it('asks for confirmation before approving an account', async () => {
    const user = userEvent.setup();
    const pending = sampleUser({ status: 'pending', emailVerified: false });
    const client = fakeClient({
      listUsers: vi.fn().mockResolvedValue([pending]),
      changeStatus: vi.fn().mockResolvedValue({ ...pending, status: 'active' }),
    });
    renderWithRoutes('/admin/users', <AdminUsersPage />, {
      user: sampleUser({ id: 'admin-1', role: 'admin', username: 'root.admin' }),
      client,
    });

    await user.click(await screen.findByRole('button', { name: 'Approve' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Approve ada.lovelace?')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Approve' }));

    expect(client.changeStatus).toHaveBeenCalledWith('user-1', 'active');
    expect(await screen.findByText('The change was saved.')).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'active', hidden: true })).toBeInTheDocument();
  });

  it('shows the API error when the user list cannot be loaded', async () => {
    const client = fakeClient({
      listUsers: vi
        .fn()
        .mockRejectedValue(
          new ApiError(503, 'dependency_unavailable', 'Users could not be loaded.'),
        ),
    });
    renderWithRoutes('/admin/users', <AdminUsersPage />, {
      user: sampleUser({ role: 'admin' }),
      client,
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('Users could not be loaded.');
  });
});
