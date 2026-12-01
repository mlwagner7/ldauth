import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { UserTable } from '../src/components/UserTable';
import { sampleUser } from './fixtures';

/**
 * Renders the user table with action spies.
 *
 * @param users Rows to show.
 * @param currentUserId Signed-in administrator id.
 * @returns Action spies.
 */
function renderTable(users: ReturnType<typeof sampleUser>[], currentUserId = 'admin-1') {
  const actions = {
    onApprove: vi.fn(),
    onDeny: vi.fn(),
    onPromote: vi.fn(),
    onDemote: vi.fn(),
  };
  render(<UserTable users={users} currentUserId={currentUserId} {...actions} />);
  return actions;
}

describe('UserTable', () => {
  it('offers approval and denial for an account that is not active', () => {
    renderTable([sampleUser({ status: 'pending' })]);

    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deny' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Promote' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Demote' })).not.toBeInTheDocument();
  });

  it('offers promotion for an active normal user', async () => {
    const user = userEvent.setup();
    const account = sampleUser({ status: 'active', role: 'user' });
    const actions = renderTable([account]);

    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Promote' }));

    expect(actions.onPromote).toHaveBeenCalledWith(account);
  });

  it('offers demotion for another administrator and not for the signed-in administrator', () => {
    renderTable(
      [
        sampleUser({ id: 'admin-1', username: 'root.admin', role: 'admin' }),
        sampleUser({ id: 'admin-2', username: 'grace.hopper', role: 'admin' }),
      ],
      'admin-1',
    );

    expect(screen.getAllByRole('button', { name: 'Demote' })).toHaveLength(1);
  });

  it('offers approval again for a denied account', () => {
    renderTable([sampleUser({ status: 'denied' })]);

    expect(screen.getByRole('button', { name: 'Approve' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Deny' })).not.toBeInTheDocument();
  });
});
