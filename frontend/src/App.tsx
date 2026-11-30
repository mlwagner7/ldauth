import { CssBaseline, ThemeProvider } from '@mui/material';

import { AuthProvider } from './contexts/AuthContext';
import { AppRoutes } from './routes/AppRoutes';
import { theme } from './theme';

/**
 * Root React component.
 *
 * @returns The themed application.
 */
export function App() {
  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <AuthProvider>
        <AppRoutes />
      </AuthProvider>
    </ThemeProvider>
  );
}
