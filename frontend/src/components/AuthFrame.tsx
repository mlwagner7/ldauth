import { Box, Paper, Stack, Typography } from '@mui/material';

import type { ReactNode } from 'react';

/**
 * Centers a sign-in style form in the window.
 *
 * @param props Title and form contents.
 * @returns Centered card.
 */
export function AuthFrame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: 'flex',
        px: 2,
        background: 'radial-gradient(circle at top, #e7eef5 0%, #eef2f6 42%, #e4ebf2 100%)',
      }}
    >
      <Paper
        elevation={0}
        sx={{
          m: 'auto',
          width: '100%',
          maxWidth: 440,
          p: { xs: 3, sm: 4 },
          border: '1px solid',
          borderColor: 'divider',
          borderRadius: 3,
          boxShadow: '0 16px 40px rgba(31, 75, 110, 0.08)',
        }}
      >
        <Stack spacing={2.5}>
          <Stack spacing={0.5}>
            <Typography variant="overline" color="primary" sx={{ letterSpacing: '0.16em' }}>
              ldauth
            </Typography>
            <Typography variant="h4" component="h1">
              {title}
            </Typography>
          </Stack>
          {children}
        </Stack>
      </Paper>
    </Box>
  );
}
