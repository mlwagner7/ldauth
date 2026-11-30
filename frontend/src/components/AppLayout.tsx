import { AppBar, Box, Button, Container, Toolbar, Typography } from '@mui/material';
import { Link as RouterLink, useNavigate } from 'react-router-dom';

import { useAuth } from '../hooks/useAuth';

import type { ReactNode } from 'react';

/**
 * Shared page frame with the product name and sign-out action.
 *
 * @param props Page content.
 * @returns Layout.
 */
export function AppLayout({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  /**
   * Ends the session and returns to the sign-in page.
   */
  async function handleSignOut(): Promise<void> {
    await logout();
    navigate('/sign-in');
  }

  return (
    <Box sx={{ minHeight: '100vh', backgroundColor: 'background.default' }}>
      <AppBar position="static" elevation={0}>
        <Toolbar>
          <Typography variant="h6" sx={{ flexGrow: 1 }}>
            ldauth
          </Typography>
          {user ? (
            <>
              {user.role === 'admin' ? (
                <Button color="inherit" component={RouterLink} to="/admin/users">
                  Users
                </Button>
              ) : null}
              <Button color="inherit" onClick={() => void handleSignOut()}>
                Sign out
              </Button>
            </>
          ) : null}
        </Toolbar>
      </AppBar>
      <Container sx={{ py: 4 }}>{children}</Container>
    </Box>
  );
}
