import { z } from 'zod';

import { passwordField, usernameField } from './fields';

/** Body for asking Firebase to send another verification message. */
export type ResendVerificationRequest = {
  username: string;
  password: string;
};

/**
 * Builds the resend-verification schema.
 *
 * @returns Strict schema.
 */
export function resendVerificationSchema(): z.ZodType<ResendVerificationRequest> {
  return z.strictObject({
    username: usernameField(),
    password: passwordField(),
  });
}
