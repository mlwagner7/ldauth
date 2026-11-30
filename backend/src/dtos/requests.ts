import { z } from 'zod';

import type { PasswordPolicy } from '../utilities/password';
import { getPasswordValidationError } from '../utilities/password';
import { getUsernameValidationError } from '../utilities/username';
import { isPlausibleEmail, normalizeEmail } from '../utilities/email';

/**
 * Request schemas for the public and internal API.
 * Objects are strict so a client cannot submit a role, status, or other unsupported field.
 */
export type RequestSchemas = {
  internalRegistration: z.ZodType<InternalRegistrationRequest>;
  browserRegistration: z.ZodType<BrowserRegistrationRequest>;
  login: z.ZodType<LoginRequest>;
  forgotPassword: z.ZodType<ForgotPasswordRequest>;
  resendVerification: z.ZodType<ResendVerificationRequest>;
  statusChange: z.ZodType<StatusChangeRequest>;
  roleChange: z.ZodType<RoleChangeRequest>;
};

export type InternalRegistrationRequest = {
  username: string;
  password: string;
  email?: string;
};

export type BrowserRegistrationRequest = {
  username: string;
  email: string;
  password: string;
  confirmPassword: string;
};

export type LoginRequest = {
  username: string;
  password: string;
};

export type ForgotPasswordRequest = {
  identifier: string;
};

export type ResendVerificationRequest = {
  username: string;
  password: string;
};

export type StatusChangeRequest = {
  status: 'active' | 'denied';
};

export type RoleChangeRequest = {
  role: 'user' | 'admin';
};

/**
 * Builds the request schemas from the configured password policy.
 *
 * @param policy Minimum and maximum password length.
 * @returns Strict Zod schemas used by controllers.
 */
export function createRequestSchemas(policy: PasswordPolicy): RequestSchemas {
  const username = z.string().superRefine((value, context) => {
    const message = getUsernameValidationError(value);
    if (message) {
      context.addIssue({ code: 'custom', message });
    }
  });

  const password = z.string().superRefine((value, context) => {
    const message = getPasswordValidationError(value, policy);
    if (message) {
      context.addIssue({ code: 'custom', message });
    }
  });

  const email = z.string().superRefine((value, context) => {
    if (!isPlausibleEmail(normalizeEmail(value))) {
      context.addIssue({ code: 'custom', message: 'Enter a valid email address.' });
    }
  });

  return {
    internalRegistration: z.strictObject({
      username,
      password,
      email: email.optional(),
    }),
    browserRegistration: z
      .strictObject({
        username,
        email,
        password,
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
      }),
    login: z.strictObject({
      username,
      password,
    }),
    forgotPassword: z.strictObject({
      identifier: z.string().min(1).max(254),
    }),
    resendVerification: z.strictObject({
      username,
      password,
    }),
    statusChange: z.strictObject({
      status: z.enum(['active', 'denied']),
    }),
    roleChange: z.strictObject({
      role: z.enum(['user', 'admin']),
    }),
  };
}
