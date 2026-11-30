import { createTheme } from '@mui/material';

/**
 * Portal theme.
 * Kept separate so the root component only assembles providers.
 */
export const theme = createTheme({
  palette: {
    primary: { main: '#1f4b6e' },
    background: { default: '#f4f6f8' },
  },
});
