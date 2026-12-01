import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { AdminUsersPage } from '../../src/pages/AdminUsersPage';
import { ApiError } from '../../src/services/apiClient';
import { sampleUser } from '../fixtures';
import { fakeClient, renderWithRoutes } from '../render';

describe('AdminUsersPage', () => {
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
