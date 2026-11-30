import { z } from 'zod';

import { passwordField, usernameField } from './fields';
import type { PasswordPolicy } from '../utilities/password';

/** Login body. */
export type LoginRequest = {
  username: string;
  password: string;
};

/**
 * Builds the login schema.
 *
 * @param policy Password length policy.
 * @returns Strict schema.
 */
export function loginSchema(policy: PasswordPolicy): z.ZodType<LoginRequest> {
  return z.strictObject({
    username: usernameField(),
    password: passwordField(policy),
  });
}
