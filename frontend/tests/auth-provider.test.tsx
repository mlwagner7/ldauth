import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthProvider } from '../src/contexts/AuthContext';
import { useAuth } from '../src/hooks/useAuth';
import { sampleUser } from './fixtures';

const { restoreSession } = vi.hoisted(() => ({
  restoreSession: vi.fn(),
}));

vi.mock('../src/services/apiClient', () => ({
  apiBaseUrl: () => 'http://localhost:3000',
  ApiClient: class ApiClient {
    restoreSession = restoreSession;
  },
}));

/**
 * Shows the session the provider restored.
 *
 * @returns Session text.
 */
function SessionStatus() {
  const { user, loading } = useAuth();
  if (loading) {
    return <div>loading</div>;
  }

  return <div>{user ? user.username : 'signed out'}</div>;
}

describe('AuthProvider', () => {
  beforeEach(() => {
    restoreSession.mockReset();
  });

  it('shows the account restored from the refresh cookie', async () => {
    restoreSession.mockResolvedValue(sampleUser());

    render(
      <AuthProvider>
        <SessionStatus />
      </AuthProvider>,
    );

    expect(await screen.findByText('ada.lovelace')).toBeInTheDocument();
  });

  it('stays signed out when the refresh cookie is missing', async () => {
    restoreSession.mockResolvedValue(null);

    render(
      <AuthProvider>
        <SessionStatus />
      </AuthProvider>,
    );

    expect(await screen.findByText('signed out')).toBeInTheDocument();
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
  });

  it('stays signed out when restoring the session fails', async () => {
    restoreSession.mockRejectedValue(new Error('unavailable'));

    render(
      <AuthProvider>
        <SessionStatus />
      </AuthProvider>,
    );

    expect(await screen.findByText('signed out')).toBeInTheDocument();
    expect(screen.queryByText('loading')).not.toBeInTheDocument();
  });
});
