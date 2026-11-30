import { createTheme } from '@mui/material';

/**
 * Portal theme.
 * Kept separate so the root component only assembles providers.
 */
export const theme = createTheme({
  palette: {
    primary: { main: '#1f4b6e' },
    background: { default: '#eef2f6' },
  },
  shape: { borderRadius: 12 },
  typography: {
    h4: { fontWeight: 650 },
    button: { textTransform: 'none', fontWeight: 600 },
  },
});
