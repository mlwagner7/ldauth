import { z } from 'zod';

import { emailField, passwordField, usernameField } from './fields';
import type { PasswordPolicy } from '../utilities/password';

/** Browser registration body. The caller cannot choose a role or status. */
export type BrowserRegistrationRequest = {
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
};

/**
 * Builds the browser registration schema.
 * Confirmation is compared here because it is a request rule, not a stored field.
 *
 * @param policy Password length policy.
 * @returns Strict schema.
 */
export function browserRegistrationSchema(
  policy: PasswordPolicy,
): z.ZodType<BrowserRegistrationRequest> {
  return z
    .strictObject({
      username: usernameField(),
      email: emailField(),
      password: passwordField(policy),
      confirmPassword: z.string(),
    })
    .superRefine((value, context) => {
      if (value.password !== value.confirmPassword) {
        context.addIssue({
          code: 'custom',
          path: ['confirmPassword'],
          message: 'Passwords do not match.',
        });
      }
    });
}
