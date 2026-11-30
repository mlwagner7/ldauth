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
export function AppLayout({
  children,
  centered = false,
}: {
  children: ReactNode;
  centered?: boolean;
}) {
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
    <Box
      sx={{
        minHeight: '100vh',
        display: 'flex',
        flexDirection: 'column',
        backgroundColor: 'background.default',
      }}
    >
      <AppBar
        position="static"
        elevation={0}
        sx={{ borderBottom: '1px solid rgba(255,255,255,0.12)' }}
      >
        <Toolbar>
          <Typography variant="h6" sx={{ flexGrow: 1, fontWeight: 650 }}>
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
      <Box sx={{ flex: 1, display: 'flex', px: 2 }}>
        <Container
          disableGutters
          sx={{
            width: '100%',
            maxWidth: centered ? 640 : 1100,
            ...(centered ? { m: 'auto' } : { mx: 'auto', my: 4 }),
          }}
        >
          {children}
        </Container>
      </Box>
    </Box>
  );
}
