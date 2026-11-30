import { browserRegistrationSchema } from './browser-registration';
import { forgotPasswordSchema } from './forgot-password';
import { internalRegistrationSchema } from './internal-registration';
import { loginSchema } from './login';
import { resendVerificationSchema } from './resend-verification';
import { roleChangeSchema } from './role-change';
import { statusChangeSchema } from './status-change';

import type { BrowserRegistrationRequest } from './browser-registration';
import type { ForgotPasswordRequest } from './forgot-password';
import type { InternalRegistrationRequest } from './internal-registration';
import type { LoginRequest } from './login';
import type { ResendVerificationRequest } from './resend-verification';
import type { RoleChangeRequest } from './role-change';
import type { StatusChangeRequest } from './status-change';
import type { PasswordPolicy } from '../utilities/password';
import type { z } from 'zod';

export type {
  BrowserRegistrationRequest,
  ForgotPasswordRequest,
  InternalRegistrationRequest,
  LoginRequest,
  ResendVerificationRequest,
  RoleChangeRequest,
  StatusChangeRequest,
};

/**
 * Schemas assembled for the controllers.
 * Each request owns its schema. This type only groups them.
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

/**
 * Builds every request schema from the configured password policy.
 *
 * @param policy Minimum and maximum password length.
 * @returns Schemas used by the controllers.
 */
export function createRequestSchemas(policy: PasswordPolicy): RequestSchemas {
  return {
    internalRegistration: internalRegistrationSchema(policy),
    browserRegistration: browserRegistrationSchema(policy),
    login: loginSchema(policy),
    forgotPassword: forgotPasswordSchema(),
    resendVerification: resendVerificationSchema(policy),
    statusChange: statusChangeSchema(),
    roleChange: roleChangeSchema(),
  };
}
