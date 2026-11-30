import { z } from 'zod';

/** Password-recovery body. The identifier may be a username or an email address. */
export type ForgotPasswordRequest = {
  identifier: string;
};

/**
 * Builds the password-recovery schema.
 * The identifier is intentionally loose so the response can stay generic.
 *
 * @returns Strict schema.
 */
export function forgotPasswordSchema(): z.ZodType<ForgotPasswordRequest> {
  return z.strictObject({
    identifier: z.string().min(1).max(254),
  });
}
