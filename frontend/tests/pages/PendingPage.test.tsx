import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { PendingPage } from '../../src/pages/PendingPage';
import { ApiError } from '../../src/services/apiClient';
import { fakeClient, renderWithRoutes } from '../render';

describe('PendingPage', () => {
  it('shows an error when another verification email cannot be sent', async () => {
    const user = userEvent.setup();
    const client = fakeClient({
      resendVerification: vi
        .fn()
        .mockRejectedValue(
          new ApiError(429, 'rate_limited', 'Too many requests. Try again later.'),
        ),
    });
    renderWithRoutes('/pending', <PendingPage />, { client });

    await user.type(screen.getByRole('textbox', { name: /^Username/ }), 'ada.lovelace');
    await user.type(screen.getByLabelText(/^Password/), 'secret');
    await user.click(screen.getByRole('button', { name: 'Resend verification email' }));

    expect(await screen.findByText('Too many requests. Try again later.')).toBeInTheDocument();
  });
});
