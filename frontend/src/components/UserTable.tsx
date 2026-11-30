import {
  Button,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
} from '@mui/material';

import type { PublicUser } from '../models/user';

/**
 * Renders the administrator user table.
 * The page supplies the actions. This component only decides which buttons a row shows.
 *
 * @param props Users and action callbacks.
 * @returns User table.
 */
export function UserTable({
  users,
  currentUserId,
  onApprove,
  onDeny,
  onPromote,
  onDemote,
}: {
  users: PublicUser[];
  currentUserId: string | undefined;
  onApprove: (user: PublicUser) => void;
  onDeny: (user: PublicUser) => void;
  onPromote: (user: PublicUser) => void;
  onDemote: (user: PublicUser) => void;
}) {
  return (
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
                    <Button size="small" onClick={() => onApprove(item)}>
                      Approve
                    </Button>
                  ) : null}
                  {item.status !== 'denied' ? (
                    <Button size="small" onClick={() => onDeny(item)}>
                      Deny
                    </Button>
                  ) : null}
                  {item.role === 'user' && item.status === 'active' ? (
                    <Button size="small" onClick={() => onPromote(item)}>
                      Promote
                    </Button>
                  ) : null}
                  {item.role === 'admin' && item.id !== currentUserId ? (
                    <Button size="small" onClick={() => onDemote(item)}>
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
  );
}
