import { z } from 'zod';

import { emailField, passwordField, usernameField } from './fields';
import type { PasswordPolicy } from '../utilities/password';

/** Internal registration body. Email is optional. Role and status are not accepted. */
export type InternalRegistrationRequest = {
  username: string;
  password: string;
  email?: string;
};

/**
 * Builds the internal registration schema.
 *
 * @param policy Password length policy.
 * @returns Strict schema.
 */
export function internalRegistrationSchema(
  policy: PasswordPolicy,
): z.ZodType<InternalRegistrationRequest> {
  return z.strictObject({
    username: usernameField(),
    password: passwordField(policy),
    email: emailField().optional(),
  });
}
