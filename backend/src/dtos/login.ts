import { z } from 'zod';

import { passwordField, usernameField } from './fields';

/** Login body. */
export type LoginRequest = {
  username: string;
  password: string;
};

/**
 * Builds the login schema.
 *
 * @returns Strict schema.
 */
export function loginSchema(): z.ZodType<LoginRequest> {
  return z.strictObject({
    username: usernameField(),
    password: passwordField(),
  });
}
