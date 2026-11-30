import { CssBaseline, ThemeProvider, createTheme } from '@mui/material';

import { AuthProvider } from './contexts/AuthContext';
import { AppRoutes } from './routes/AppRoutes';

const theme = createTheme({
  palette: {
    primary: { main: '#1f4b6e' },
    background: { default: '#f4f6f8' },
  },
});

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
