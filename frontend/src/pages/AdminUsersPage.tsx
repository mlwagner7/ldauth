import { Alert, Stack, Typography } from '@mui/material';
import { useEffect, useState } from 'react';

import { AppLayout } from '../components/AppLayout';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { UserTable } from '../components/UserTable';
import { useAuth } from '../hooks/useAuth';
import { ApiError } from '../services/apiClient';

import type { PublicUser } from '../models/user';

type PendingAction = {
  title: string;
  message: string;
  confirmLabel: string;
  run: () => Promise<void>;
};

/**
 * Administrator user management page.
 * The buttons call the API. Hiding a button is only a convenience. The API still enforces authorization.
 *
 * @returns Administration page.
 */
export function AdminUsersPage() {
  const { client, user } = useAuth();
  const [users, setUsers] = useState<PublicUser[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const [action, setAction] = useState<PendingAction | null>(null);

  useEffect(() => {
    let active = true;
    client
      .listUsers()
      .then((loaded) => {
        if (active) {
          setUsers(loaded);
        }
      })
      .catch((caught: unknown) => {
        if (active) {
          setError(caught instanceof ApiError ? caught.message : 'Users could not be loaded.');
        }
      });

    return () => {
      active = false;
    };
  }, [client]);

  /**
   * Replaces one user in the table after a successful change.
   *
   * @param updated User returned by the API.
   */
  function replaceUser(updated: PublicUser): void {
    setUsers((current) => current.map((item) => (item.id === updated.id ? updated : item)));
  }

  /**
   * Runs the confirmed action and shows the API result.
   */
  async function confirmAction(): Promise<void> {
    if (!action) {
      return;
    }

    setPending(true);
    setError('');
    setNotice('');
    try {
      await action.run();
      setNotice('The change was saved.');
      setAction(null);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'The change could not be saved.');
      setAction(null);
    } finally {
      setPending(false);
    }
  }

  return (
    <AppLayout>
      <Stack spacing={2}>
        <Typography variant="h4">Users</Typography>
        {notice ? <Alert severity="success">{notice}</Alert> : null}
        {error ? <Alert severity="error">{error}</Alert> : null}
        <UserTable
          users={users}
          currentUserId={user?.id}
          onApprove={(item) =>
            setAction({
              title: 'Approve account',
              message: `Approve ${item.username}?`,
              confirmLabel: 'Approve',
              run: async () => replaceUser(await client.changeStatus(item.id, 'active')),
            })
          }
          onDeny={(item) =>
            setAction({
              title: 'Deny account',
              message: `Deny ${item.username}?`,
              confirmLabel: 'Deny',
              run: async () => replaceUser(await client.changeStatus(item.id, 'denied')),
            })
          }
          onPromote={(item) =>
            setAction({
              title: 'Promote to admin',
              message: `Give ${item.username} the admin role?`,
              confirmLabel: 'Promote',
              run: async () => replaceUser(await client.changeRole(item.id, 'admin')),
            })
          }
          onDemote={(item) =>
            setAction({
              title: 'Demote administrator',
              message: `Change ${item.username} to a normal user?`,
              confirmLabel: 'Demote',
              run: async () => replaceUser(await client.changeRole(item.id, 'user')),
            })
          }
        />
      </Stack>
      <ConfirmDialog
        open={action !== null}
        title={action?.title ?? ''}
        message={action?.message ?? ''}
        confirmLabel={action?.confirmLabel ?? 'Confirm'}
        pending={pending}
        onCancel={() => setAction(null)}
        onConfirm={() => void confirmAction()}
      />
    </AppLayout>
  );
}
