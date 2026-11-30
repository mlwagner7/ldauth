import {
  Alert,
  Button,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { useEffect, useState } from 'react';

import { AppLayout } from '../components/AppLayout';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { useAuth } from '../hooks/useAuth';
import type { PublicUser } from '../models/user';
import { ApiError } from '../services/apiClient';

type PendingAction = {
  user: PublicUser;
  title: string;
  message: string;
  confirmLabel: string;
  run: () => Promise<void>;
};

/**
 * Administrator user table.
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
        <Paper>
          <Table>
            <TableHead>
              <TableRow>
                <TableCell>Username</TableCell>
                <TableCell>Role</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Registered</TableCell>
                <TableCell>Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {users.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>{item.username}</TableCell>
                  <TableCell>{item.role}</TableCell>
                  <TableCell>{item.status}</TableCell>
                  <TableCell>{new Date(item.createdAt).toLocaleString()}</TableCell>
                  <TableCell>
                    <Stack direction="row" spacing={1}>
                      {item.status !== 'active' ? (
                        <Button
                          size="small"
                          onClick={() =>
                            setAction({
                              user: item,
                              title: 'Approve account',
                              message: `Approve ${item.username}?`,
                              confirmLabel: 'Approve',
                              run: async () =>
                                replaceUser(await client.changeStatus(item.id, 'active')),
                            })
                          }
                        >
                          Approve
                        </Button>
                      ) : null}
                      {item.status !== 'denied' ? (
                        <Button
                          size="small"
                          onClick={() =>
                            setAction({
                              user: item,
                              title: 'Deny account',
                              message: `Deny ${item.username}?`,
                              confirmLabel: 'Deny',
                              run: async () =>
                                replaceUser(await client.changeStatus(item.id, 'denied')),
                            })
                          }
                        >
                          Deny
                        </Button>
                      ) : null}
                      {item.role === 'user' && item.status === 'active' ? (
                        <Button
                          size="small"
                          onClick={() =>
                            setAction({
                              user: item,
                              title: 'Promote to admin',
                              message: `Give ${item.username} the admin role?`,
                              confirmLabel: 'Promote',
                              run: async () =>
                                replaceUser(await client.changeRole(item.id, 'admin')),
                            })
                          }
                        >
                          Promote
                        </Button>
                      ) : null}
                      {item.role === 'admin' && item.id !== user?.id ? (
                        <Button
                          size="small"
                          onClick={() =>
                            setAction({
                              user: item,
                              title: 'Demote administrator',
                              message: `Change ${item.username} to a normal user?`,
                              confirmLabel: 'Demote',
                              run: async () =>
                                replaceUser(await client.changeRole(item.id, 'user')),
                            })
                          }
                        >
                          Demote
                        </Button>
                      ) : null}
                    </Stack>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Paper>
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
