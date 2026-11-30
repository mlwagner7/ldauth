import { z } from 'zod';

import { passwordField, usernameField } from './fields';
import type { PasswordPolicy } from '../utilities/password';

/** Body for asking Firebase to send another verification message. */
export type ResendVerificationRequest = {
  username: string;
  password: string;
};

/**
 * Builds the resend-verification schema.
 *
 * @param policy Password length policy.
 * @returns Strict schema.
 */
export function resendVerificationSchema(
  policy: PasswordPolicy,
): z.ZodType<ResendVerificationRequest> {
  return z.strictObject({
    username: usernameField(),
    password: passwordField(policy),
  });
}
