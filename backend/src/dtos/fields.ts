import { z } from 'zod';

import { isPlausibleEmail, normalizeEmail } from '../utilities/email';
import { getUsernameValidationError } from '../utilities/username';

/**
 * Username field. The value is checked by the username policy and is not trimmed here.
 *
 * @returns Strict username schema.
 */
export function usernameField(): z.ZodType<string> {
  return z.string().superRefine((value, context) => {
    const message = getUsernameValidationError(value);
    if (message) {
      context.addIssue({ code: 'custom', message });
    }
  });
}

/**
 * Password field.
 * The characters are not trimmed or judged here. Firebase accepts or rejects the password.
 *
 * @returns Password schema.
 */
export function passwordField(): z.ZodType<string> {
  return z.string();
}

/**
 * Email field. The address is checked after normalization, and the original characters stay in the value.
 *
 * @returns Strict email schema.
 */
export function emailField(): z.ZodType<string> {
  return z.string().superRefine((value, context) => {
    if (!isPlausibleEmail(normalizeEmail(value))) {
      context.addIssue({ code: 'custom', message: 'Enter a valid email address.' });
    }
  });
}
