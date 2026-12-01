import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ForgotPasswordPage } from '../../src/pages/ForgotPasswordPage';
import { fakeClient, renderWithRoutes } from '../render';

describe('ForgotPasswordPage', () => {
  it('shows the generic recovery message', async () => {
    const user = userEvent.setup();
    const client = fakeClient({
      forgotPassword: vi.fn().mockResolvedValue('If the account can recover, a message was sent.'),
    });
    renderWithRoutes('/forgot-password', <ForgotPasswordPage />, { client });

    await user.type(screen.getByRole('textbox', { name: /^Username or email/ }), 'ada.lovelace');
    await user.click(screen.getByRole('button', { name: 'Send recovery email' }));

    expect(client.forgotPassword).toHaveBeenCalledWith('ada.lovelace');
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'If the account can recover, a message was sent.',
    );
  });
});
