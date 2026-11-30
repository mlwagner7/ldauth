import { z } from 'zod';

import { emailField, passwordField, usernameField } from './fields';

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
 * @returns Strict schema.
 */
export function browserRegistrationSchema(): z.ZodType<BrowserRegistrationRequest> {
  return z
    .strictObject({
      username: usernameField(),
      email: emailField(),
      password: passwordField(),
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
