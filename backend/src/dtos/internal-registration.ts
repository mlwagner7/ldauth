import { z } from 'zod';

import { emailField, passwordField, usernameField } from './fields';

/** Internal registration body. Email is optional. Role and status are not accepted. */
export type InternalRegistrationRequest = {
  username: string;
  password: string;
  email?: string;
};

/**
 * Builds the internal registration schema.
 *
 * @returns Strict schema.
 */
export function internalRegistrationSchema(): z.ZodType<InternalRegistrationRequest> {
  return z.strictObject({
    username: usernameField(),
    password: passwordField(),
    email: emailField().optional(),
  });
}
